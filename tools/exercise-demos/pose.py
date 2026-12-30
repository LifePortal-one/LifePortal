"""Pose solver: every bone gets a world 'delta' D (pose = D @ rest). Left side is solved, right is mirrored."""
import bpy,math
import numpy as np
from mathutils import Matrix,Vector,Quaternion
X,Y,Z=Vector((1,0,0)),Vector((0,1,0)),Vector((0,0,1))
def rot(axis,deg): return Matrix.Rotation(math.radians(deg),3,axis)
def about(R,p,q=None):
    """rotate by R (3x3) taking rest point p to q"""
    q=p if q is None else q
    M=R.to_4x4(); M.translation=q-R@p; return M
def frame(a,b):
    a=a.normalized(); b=(b-a*b.dot(a)).normalized(); c=a.cross(b); return Matrix((a,b,c)).transposed()
def slerp(A,B,t): return A.to_quaternion().slerp(B.to_quaternion(),t).to_matrix()
def swing(a,b): return a.rotation_difference(b).to_matrix()
def lift(up):
    """how far the collarbone really goes up: a raised arm takes the whole shoulder with it, about 30 degrees overhead"""
    return min(31,up*(1+LIFT*ss(3,12,up))) if up>0 else up
LIFT=1.6
class Figure:
    def __init__(s,rig):
        s.rig=rig; B=rig.data.bones; s.B=B
        s.rest={b.name:b.matrix_local.copy() for b in B}; s.order=[b.name for b in B]; s.par={b.name:b.parent.name if b.parent else None for b in B}
        h=lambda n:B[n].head_local.copy(); t=lambda n:B[n].tail_local.copy(); s.h,s.t=h,t
        s.hip,s.knee,s.ankle=h('upperleg01.L'),h('lowerleg01.L'),h('foot.L')
        s.sh,s.el,s.wr=h('upperarm01.L'),h('lowerarm01.L'),h('wrist.L')
        s.clav=h('clavicle.L'); s.hipc=Vector((0,s.hip.y,s.hip.z)); s.ball=h('toe2-1.L')
        s.thigh=(s.knee-s.hip).length; s.shin=(s.ankle-s.knee).length; s.ua=(s.el-s.sh).length; s.fa=(s.wr-s.el).length
        kn=t('metacarpal2.L'); d=(kn-s.wr).normalized(); l=(t('metacarpal4.L')-t('metacarpal1.L')); l=(l-d*l.dot(d)).normalized()
        n=d.cross(l)
        # palm side: towards the thumb/finger curl. fingertips bend towards the palm in rest
        if (t('finger3-3.L')-kn).dot(n)<0: n=-n
        s.hd,s.hl,s.hn,s.kn=d,l,n,kn; s.handlen=(kn-s.wr).length
        for pb in rig.pose.bones: pb.rotation_mode='QUATERNION'
        s.soften()
    def soften(s):
        """Around the shoulder the skin follows the bones by plain averaging. The volume-keeping blend used elsewhere
        swings the armpit out with a raised arm: the shoulder balloons and the sleeve edge tears."""
        for o in bpy.data.objects:
            if o.type!='MESH' or 'Arm' not in o.modifiers or 'ArmSh' in o.modifiers or o.name[:4] not in('Body','Top'): continue
            g=o.vertex_groups.new(name='Shoulder')
            for v in o.data.vertices:
                d=(Vector((abs(v.co.x),v.co.y,v.co.z))-s.sh).length/s.ua; w=1-ss(.62,.95,d)
                if w>0: g.add([v.index],w,'REPLACE')
            m=o.modifiers.new('ArmSh','ARMATURE'); m.object=s.rig; m.use_deform_preserve_volume=False; m.use_multi_modifier=True; m.vertex_group='Shoulder'; o.modifiers.move(len(o.modifiers)-1,1)
    def grip(s,r,along=.93,thick=.011):
        return s.wr+s.hd*s.handlen*along+s.hn*(r+thick)
    def solve(s,p):
        """p: pelvis(pos,R) chest(R) head(R) foot(ankle pos,R,toeR) knee(dir) clav(up,fwd) hand{pos|grip,r,d,n|l} elbow(dir) curl thumb"""
        D={}; Rp=p['pelvisR']; Dp=about(Rp,s.hipc,p['pelvis']); D['root']=Dp
        Rc=p.get('chestR',Rp); cur=Dp
        for b,f in (('spine05',.12),('spine04',.35),('spine03',.6),('spine02',.85),('spine01',1)):
            cur=about(slerp(Rp,Rc,f),s.h(b),cur@s.h(b)); D[b]=cur
        chest=D['spine01']; s.chest=chest; Rh=p.get('headR',Rc)
        for b,f in (('neck01',.25),('neck02',.5),('neck03',.75),('head',1)):
            cur=about(slerp(Rc,Rh,f),s.h(b),cur@s.h(b)); D[b]=cur
        L={}
        # --- leg
        fR=p['footR']; L['foot.L']=about(fR,s.ankle,p['ankle'])
        tR=p.get('toeR',fR)
        for i in range(1,6): L[f'toe{i}-1.L']=about(tR,s.ball,L['foot.L']@s.ball)
        H=Dp@s.hip; A=p['ankle']; kp,res=s.ik(H,A,s.thigh,s.shin,p['knee']); s.legres=res; s.kneep=kp; s.hipp=H
        ax0=X-(s.knee-s.hip).normalized()*(s.knee-s.hip).normalized().x
        u0=(s.knee-s.hip).normalized(); v0=(s.ankle-s.knee).normalized(); u1=(kp-H).normalized(); v1=(A-kp).normalized()
        hg=(-p['knee']).cross(Z) if False else None
        nrm=u1.cross(v1)
        pole=p['knee']-u1*p['knee'].dot(u1); hinge=pole.cross(u1).normalized()   # points to +X for a forward knee
        if hinge.x<0 and p.get('hingepos',True): hinge=-hinge
        Rt=frame(u1,hinge)@frame(u0,X).transposed(); Rs=frame(v1,hinge)@frame(v0,X).transposed()
        Rsw=swing(Rp@u0,u1)@Rp
        L['upperleg01.L']=about(slerp(Rsw,Rt,.5),s.hip,H); L['upperleg02.L']=about(Rt,s.h('upperleg02.L'),L['upperleg01.L']@s.h('upperleg02.L'))
        # keep the knee exact
        L['upperleg02.L']=about(Rt,s.knee,kp)
        L['lowerleg01.L']=about(Rs,s.knee,kp); Rf=swing(fR@v0,v1)@fR; L['lowerleg02.L']=about(slerp(Rs,Rf,.4),s.ankle,A)
        # --- arm
        up,fw=p.get('clav',(0,0)); up=lift(up); Rcl=chest.to_3x3()@rot(Z,-fw)@rot(Y,-up); L['clavicle.L']=about(Rcl,s.clav,chest@s.clav)
        L['shoulder01.L']=L['clavicle.L']; Sp=L['clavicle.L']@s.sh
        d1=p['hd'].normalized(); 
        if 'hl' in p: l1=p['hl']; l1=(l1-d1*l1.dot(d1)).normalized(); n1=d1.cross(l1)*(1 if s.hd.cross(s.hl).dot(s.hn)>0 else -1)
        Rh_=Matrix((d1,l1,n1)).transposed()@Matrix((s.hd,s.hl,s.hn)).transposed().transposed()
        hold=s.grip(p.get('r',.014),p.get('along',.84),p.get('thick',.013)); g=hold if 'grip' in p else s.wr
        G=p['grip'] if 'grip' in p else p['wrist']; Wp=G-Rh_@(g-s.wr); s.wrp=Wp
        e,res=s.ik(Sp,Wp,s.ua,s.fa,p['elbow']); s.armres=res; s.elp=e; s.shp=Sp
        if res>1e-4:   # out of reach: hand follows the arm
            Wp=e+(Wp-e).normalized()*s.fa
        a0=(s.el-s.sh).normalized(); b0=(s.wr-s.el).normalized(); a1=(e-Sp).normalized(); b1=(Wp-e).normalized()
        h0=a0.cross(b0).normalized(); pole=p['elbow']-a1*p['elbow'].dot(a1); h1=(-pole).cross(a1).normalized()*-1
        if a1.cross(b1).length>.05: h1=a1.cross(b1).normalized()
        Ra=frame(a1,h1)@frame(a0,h0).transposed(); Rb=frame(b1,h1)@frame(b0,h0).transposed()
        Rsw=swing(Rcl@a0,a1)@Rcl
        L['upperarm01.L']=about(slerp(Rsw,Ra,.45),s.sh,Sp); L['upperarm02.L']=about(Ra,s.el,e)
        Rf=swing(Rh_@b0,b1)@Rh_       # forearm turned with the hand
        s.twist=math.degrees((Rb.transposed()@Rf).to_quaternion().angle); s.wristbend=math.degrees((Rh_@b0).angle(b1))
        L['lowerarm01.L']=about(slerp(Rb,Rf,.3),s.el,e); L['lowerarm02.L']=about(slerp(Rb,Rf,.8),s.wr,Wp)
        L['wrist.L']=about(Rh_,s.wr,Wp); s.gripp=L['wrist.L']@hold
        c=p.get('curl',(62,88,50)); ax=s.hd.cross(s.hn)   # rotating hd towards the palm
        for f in range(2,6):
            cur=L['wrist.L']; R=Matrix.Identity(3)
            for j,ang in enumerate(c):
                b=f'finger{f}-{j+1}.L'; R=R@rot(ax,ang+(f-2)*2*(j==0)); cur=about(Rh_@R,s.h(b),cur@s.h(b)); L[b]=cur
        d_,l_,n_=s.hd,s.hl,s.hn; cur=L['wrist.L']; R=Matrix.Identity(3)
        aims=p.get('thumb',((.62,-.42,.62),(.60,.10,.80),(.92,.38,-.05)))   # wraps over the bar: along d, l, n of the hand
        for j,(x,y,z) in enumerate(aims or ()):
            b=f'finger1-{j+1}.L'; r0=(s.t(b)-s.h(b)).normalized(); R=swing(R@r0,(d_*x+l_*y+n_*z).normalized())@R
            cur=about(Rh_@R,s.h(b),cur@s.h(b)); L[b]=cur
        M=Matrix.Diagonal((-1,1,1,1))
        for k,v in L.items(): D[k]=v; D[k[:-1]+'R']=M@v@M
        s.D=D; return D
    def solve2(s,p,q):
        """left side from p, right side from q (q is written as if it were a left side)"""
        Dq=s.solve(q); r={k:v for k,v in Dq.items() if k.endswith('.R')}; s.other=dict(gripp=s.gripp.copy(),hipp=s.hipp,kneep=s.kneep,elp=s.elp,shp=s.shp,wrp=s.wrp,legres=s.legres,armres=s.armres,wristbend=s.wristbend,ax=(Dq['wrist.L'].to_3x3()@s.hl))
        D=s.solve(p); D.update(r); s.D=D; return D
    def ik(s,a,b,l1,l2,pole):
        v=b-a; d=v.length; res=max(0,d-(l1+l2)*.9995); d=min(d,(l1+l2)*.9995); u=v.normalized()
        x=(l1*l1-l2*l2+d*d)/(2*d); y=math.sqrt(max(0,l1*l1-x*x)); p=(pole-u*pole.dot(u)).normalized()
        return a+u*x+p*y,res
    def apply(s,D,frame=None):
        full={}
        for n in s.order:
            pa=s.par[n]; Dp=full[pa] if pa else Matrix.Identity(4); full[n]=D.get(n,Dp)
            r=s.rest[n]; m=r.inverted()@Dp.inverted()@full[n]@r
            pb=s.rig.pose.bones[n]; pb.matrix_basis=m
            if frame is not None and (n in D):
                pb.keyframe_insert('location',frame=frame); pb.keyframe_insert('rotation_quaternion',frame=frame)
def ang(a,b,c): return math.degrees((a-b).angle(c-b))
# ---------------- muscles
def ss(a,b,x): t=min(1,max(0,(x-a)/(b-a))); return t*t*(3-2*t)
def win(a,b,x,s=.06): return ss(a-s,a+s,x)*(1-ss(b-s,b+s,x))
def muscle(F,name,p,arm):
    p=Vector((abs(p.x),p.y,p.z))
    def limb(a,b,fwd):
        u=(b-a).normalized(); t=(p-a).dot(u)/(b-a).length; q=p-a-u*(p-a).dot(u); f=(fwd-u*fwd.dot(u)).normalized()
        q=q.normalized() if q.length>1e-6 else f; return t,q.dot(f),q
    notarm=1-ss(.35,.65,arm); isarm=ss(.35,.65,arm); hz=F.hip.z; shz=F.sh.z; ym=F.hip.y+.005
    if name in('quads','hamstrings','adductors'):
        t,f,q=limb(F.hip,F.knee,-Y); base=notarm
        if name=='quads':
            top=.03+.20*ss(.0,.9,-q.x)+.05*ss(.3,1,f); low=.93-.05*ss(-.2,.9,q.x)-.10*ss(.55,.95,f)*0
            side=F.wrapside=q.x/max(.2,abs(f)+.2)
            groove=1-.45*math.exp(-((abs(q.x+.03)-.40)/.07)**2)*win(.25,.86,t,.08)   # between the heads
            knee=1-ss(.80,.9,t)*ss(.80,.97,f)                                       # tendon above the kneecap
            return base*ss(-.12,.18,f)*ss(top,top+.10,t)*(1-ss(low-.05,low+.03,t))*groove*knee
        if name=='hamstrings': return base*ss(.2,.5,-f)*win(.27,.90,t)*(1-.4*math.exp(-(q.x/.10)**2)*win(.3,.95,t))
        return base*ss(.5,.8,-q.x)*win(.1,.6,t)
    if name=='calves':
        t,f,q=limb(F.knee,F.ankle,Y); return notarm*ss(-.1,.3,f)*win(.08,.6,t)
    if name=='glutes': dx=(p.x-.078)/.088; dz=(p.z-(hz+.005)+.25*(p.x-.078))/.098; return notarm*ss(ym+.005,ym+.035,p.y)*(1-ss(.82,1.08,math.hypot(dx,dz)))*ss(.003,.012,p.x)
    if name=='biceps':
        t,f,q=limb(F.sh,F.el,F.wr-F.el); return isarm*ss(-.05,.45,f)*(1-ss(.72,1.05,math.hypot((t-.60)/.42,.55*(1-f))))
    if name=='triceps':
        t,f,q=limb(F.sh,F.el,F.el-F.wr); return isarm*ss(-.1,.3,f)*win(.22,.93,t)
    if name=='forearms':
        t,f,q=limb(F.el,F.wr,Z); return isarm*ss(.0,.22,t)*(1-ss(.45,.85,t))
    if name in('front_delts','side_delts'):
        c=F.sh+Vector((.022,0,.0)); r=1-ss(.062,.088,(p-c-Vector((.01,0,-.02))).length)
        out=(p-F.sh).dot(Vector((.74,0,.67)))   # not in the armpit, and not down the side of the shirt
        return r*(ss(-.035,-.008,out) if F.cloth else ss(-.062,-.034,out))*ss(F.sh.x-.045,F.sh.x-.02,p.x)*(1-ss(F.sh.y+.0,F.sh.y+.03,p.y) if name=='front_delts' else 1)
    if name=='chest':
        if F.sh.z<1.36:   # the woman: the fan of the muscle from the breastbone and collarbone to the armpit, above the bust
            k=F.sh.x; low=shz-.088+.050*min(1,max(0,p.x/k)); top=shz-.012+.012*min(1,p.x/k)
            return .85*(1-ss(.45,.85,arm))*(1-ss(F.sh.y-.03,F.sh.y-.005,p.y))*ss(low-.022,low+.022,p.z)*(1-ss(top-.02,top+.008,p.z))*ss(.002,.014,p.x)
        k=F.sh.x; dx=(p.x-.40*k)/(.46*k); dz=(p.z-(shz-.088+.10*(p.x-.4*k)))/(.082 if p.z>shz-.088 else .078)
        rr=(abs(dx)**2.6+abs(dz)**2.4)**(1/2.5)
        return (1-ss(.45,.85,arm))*(1-ss(F.sh.y-.03,F.sh.y-.005,p.y))*(1-ss(.84,1.08,rr))*ss(.002,.012,p.x)
    if name=='abs':
        z0,z1=hz+(.092 if F.sh.z<1.36 else .03),shz-.19;   # hers ends at the waistband
        u=(p.z-z0)/(z1-z0); w=.040+.022*min(1,max(0,u))
        lines=max(math.exp(-((u-c)/.03)**2) for c in(.45,.65,.85)); mid=math.exp(-(p.x/.006)**2)
        return notarm*(1-ss(ym-.06,ym-.03,p.y))*win(0,1,u,.05)*(1-ss(w,w+.018,p.x))*(1-.45*max(lines,mid))
    if name=='obliques': return notarm*win(hz+.09-.5*max(0,.13-p.x),shz-.21+.6*max(0,p.x-.10),p.z,.03)*ss(.075,.095,p.x)*(1-ss(ym+.03,ym+.06,p.y))
    if name=='lower_back': return notarm*ss(ym+.03,ym+.05,p.y)*win(hz+.10,hz+.33,p.z,.03)*(1-ss(.0,.022,abs(p.x-.030)-.012*(1-ss(hz+.14,hz+.33,p.z))))
    if name=='traps': return notarm*ss(F.sh.y+.0,F.sh.y+.03,p.y)*win(shz-.16,shz+.09,p.z,.02)*(1-ss(.05,.1,p.x-.5*max(0,p.z-shz+.03)))
    if name=='rear_delts':
        c=F.sh+Vector((.012,.02,-.012)); r=1-ss(.055,.085,(p-c).length); return r*ss(F.sh.y-.005,F.sh.y+.02,p.y)
    if name=='lats':   # wings: from under the armpit, narrowing to the waist
        u=(p.z-(hz+.17))/(shz-.10-hz-.17); u=min(1.2,max(-.2,u)); inn=.030+.055*max(0,u-.55); return notarm*win(0,1,u,.09)*ss(inn,inn+.025,p.x)*ss(ym-.01-.02*u,ym+.03-.02*u,p.y)
    if name=='mid_back': return notarm*ss(F.sh.y+.0,F.sh.y+.03,p.y)*win(shz-.19,shz-.02,p.z,.025)*(1-ss(.065,.105,p.x))*ss(.002,.010,p.x)
    if name=='neck_traps': return notarm*win(shz+.005,shz+.10,p.z,.02)*ss(F.sh.y-.045,F.sh.y-.015,p.y)*(1-ss(.10,.15,p.x))
    if name=='neck': return notarm*win(shz+.055,shz+.135,p.z,.02)*(1-ss(.055,.085,p.x))*(1-ss(F.sh.y+.05,F.sh.y+.08,p.y))
    if name=='abductors':
        t,f,q=limb(F.hip,F.knee,X); return notarm*ss(.45,.8,f)*win(-.10,.35,t,.08)
    raise KeyError(name)
def paint(F,prim,sec):
    soft='glutes' in sec; sec=[m for m in sec if m!='glutes']   # amber on the seat of the shorts reads as bare skin: a softer red there
    for o in bpy.data.objects:
        if o.type!='MESH' or 'hl' not in o.data.attributes or o.name[:4] not in('Body','Top','Bott'): continue
        cloth=F.cloth=o.name[:3]=='Top'; P1,S1=[[m for m in q if not(cloth and m in('biceps','triceps','forearms'))] for q in(prim,sec)]
        names={g.index:g.name for g in o.vertex_groups}; a=[];b=[]
        for v in o.data.vertices:
            arm=sum(g.weight for g in v.groups if names[g.group].split('.')[0] in('upperarm01','upperarm02','lowerarm01','lowerarm02','wrist') or names[g.group].startswith(('finger','metac')))
            x=max([muscle(F,m,v.co,arm) for m in P1]+[.5*muscle(F,'glutes',v.co,arm)*soft]); y=max([muscle(F,m,v.co,arm) for m in S1] or [0])
            if getattr(F,'only',0)*v.co.x<0: x=y=0   # one side works: only=1 left, -1 right
            a.append(x); b.append(y*(1-x))
        o.data.attributes['hl'].data.foreach_set('value',a)
        h=o.data.attributes.get('hl2') or o.data.attributes.new('hl2','FLOAT','POINT'); h.data.foreach_set('value',b)
def glow_nodes():
    """primary = red, secondary = amber (glutes: a softer red); strength driven by two named Value nodes"""
    out=[]
    for m in bpy.data.materials:
        if not m.node_tree or 'HL' not in m.node_tree.nodes: continue
        nt=m.node_tree; b=nt.nodes['Principled BSDF']; mx=nt.nodes['HL']; base=mx.inputs['A'].default_value[:]
        at=mx.inputs['Factor'].links[0].from_node; at2=nt.nodes.new('ShaderNodeAttribute'); at2.attribute_name='hl2'
        val=nt.nodes.new('ShaderNodeValue'); val.name='Glow'; val.outputs[0].default_value=1
        def mul(x,y,k):
            n=nt.nodes.new('ShaderNodeMath'); n.operation='MULTIPLY'; nt.links.new(x,n.inputs[0])
            if y is None: n.inputs[1].default_value=k
            else: nt.links.new(y,n.inputs[1])
            return n.outputs[0]
        f1=mul(mul(at.outputs['Fac'],val.outputs[0],0),None,.92); f2=mul(mul(at2.outputs['Fac'],val.outputs[0],0),None,.6)
        m2=nt.nodes.new('ShaderNodeMix'); m2.data_type='RGBA'; m2.inputs['A'].default_value=base; m2.inputs['B'].default_value=(.90,.26,.045,1)
        nt.links.new(f2,m2.inputs['Factor']); nt.links.new(m2.outputs['Result'],mx.inputs['A']); mx.inputs['B'].default_value=(.80,.022,.022,1); nt.links.new(f1,mx.inputs['Factor'])
        nt.links.new(mx.outputs['Result'],b.inputs['Emission Color']); 
        add=nt.nodes.new('ShaderNodeMath'); add.operation='MULTIPLY_ADD'; nt.links.new(f1,add.inputs[0]); add.inputs[1].default_value=.16; nt.links.new(mul(f2,None,.12),add.inputs[2]); nt.links.new(add.outputs[0],b.inputs['Emission Strength'])
        out.append(val)
    return out
