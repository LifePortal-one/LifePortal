"""Builds one clothed figure (male|female) from MakeHuman's CC0 base mesh and saves <sex>.blend."""
import bpy,sys,os,math,random
import numpy as np
from mathutils import Vector,Matrix,kdtree
WORK=os.environ.get('DEMO_WORK',os.getcwd())
sex=sys.argv[-1]; F=sex=='female'
bpy.ops.wm.read_factory_settings(use_empty=True)
import addon_utils; addon_utils.enable('bl_ext.user_default.mpfb',default_set=True)
from bl_ext.user_default.mpfb.services.humanservice import HumanService
from bl_ext.user_default.mpfb.services.targetservice import TargetService
d=TargetService.get_default_macro_info_dict()
if F: d.update(gender=0.0,age=.5,muscle=.8,weight=.42,height=.5,proportions=.85,cupsize=.4,firmness=.8)
else: d.update(gender=1.0,age=.52,muscle=.97,weight=.5,height=.5,proportions=.85)
h=HumanService.create_human(macro_detail_dict=d)
rig=HumanService.add_builtin_rig(h,'default')
rig.name='Rig'
# bake shape keys
dg=bpy.context.evaluated_depsgraph_get()
n=len(h.data.vertices); co=np.empty(n*3)
if h.data.shape_keys:
    basis=np.empty(n*3); h.data.shape_keys.key_blocks[0].data.foreach_get('co',basis); co=basis.copy()
    for k in h.data.shape_keys.key_blocks[1:]:
        v=np.empty(n*3); k.data.foreach_get('co',v); co+=(v-basis)*k.value
    h.shape_key_clear()
    h.data.vertices.foreach_set('co',co)
else: h.data.vertices.foreach_get('co',co)
co=co.reshape(-1,3)
for m in list(h.modifiers): h.modifiers.remove(m)
h.parent=None
h.data.update()
print('height',co[:13380,2].min(),co[:13380,2].max(),'rig',rig.location,rig.scale)
gi={g.name:g.index for g in h.vertex_groups}
def members(name): 
    i=gi[name]; return {v.index for v in h.data.vertices if any(g.group==i and g.weight>.5 for g in v.groups)}
scalp=members('scalp')
bones=[b.name for b in rig.data.bones]
bidx={gi[b]:b for b in bones if b in gi}
W=[{bidx[g.group]:g.weight for g in v.groups if g.group in bidx and g.weight>1e-4} for v in h.data.vertices]
print('tights weighted',sum(1 for i in range(15328,18002) if W[i]),'eye',W[14600])
faces=[tuple(p.vertices) for p in h.data.polygons]
nrm=np.empty(n*3); h.data.vertices.foreach_get('normal',nrm); nrm=nrm.reshape(-1,3)
J={b.name:(np.array(b.head_local),np.array(b.tail_local)) for b in rig.data.bones}
# ---------- helpers
def material(name,color,rough=.6,sss=0,hl=False,spec=.3,sheen=0,bump=0):
    m=bpy.data.materials.new(name); m.use_nodes=True; nt=m.node_tree; b=nt.nodes['Principled BSDF']
    b.inputs['Roughness'].default_value=rough; b.inputs['Specular IOR Level'].default_value=spec
    b.inputs['Base Color'].default_value=(*color,1)
    if sss:
        b.inputs['Subsurface Weight'].default_value=sss; b.inputs['Subsurface Scale'].default_value=.02
        b.inputs['Subsurface Radius'].default_value=(1,.35,.2)
    if sheen: b.inputs['Sheen Weight'].default_value=sheen
    if hl:
        mix=nt.nodes.new('ShaderNodeMix'); mix.data_type='RGBA'; mix.name='HL'
        at=nt.nodes.new('ShaderNodeAttribute'); at.attribute_name='hl'
        mix.inputs['A'].default_value=(*color,1); mix.inputs['B'].default_value=(.85,.07,.05,1)
        nt.links.new(at.outputs['Fac'],mix.inputs['Factor']); nt.links.new(mix.outputs['Result'],b.inputs['Base Color'])
    if bump:
        nz=nt.nodes.new('ShaderNodeTexNoise'); nz.inputs['Scale'].default_value=350
        bp=nt.nodes.new('ShaderNodeBump'); bp.inputs['Strength'].default_value=bump; bp.inputs['Distance'].default_value=.001
        nt.links.new(nz.outputs[0],bp.inputs['Height']); nt.links.new(bp.outputs[0],b.inputs['Normal'])
    return m
def make(name,verts,fcs,weights,mats,matidx=None,src=None,subsurf=1,thick=0):
    me=bpy.data.meshes.new(name); me.from_pydata([tuple(v) for v in verts],[],fcs); me.update()
    o=bpy.data.objects.new(name,me); bpy.context.collection.objects.link(o)
    for m in mats: me.materials.append(m)
    if matidx is not None: me.polygons.foreach_set('material_index',matidx)
    me.polygons.foreach_set('use_smooth',[True]*len(me.polygons))
    vg={}
    for i,w in enumerate(weights):
        for b,x in w.items():
            if b not in vg: vg[b]=o.vertex_groups.new(name=b)
            vg[b].add([i],x,'REPLACE')
    if src is not None:
        a=me.attributes.new('src','INT','POINT'); a.data.foreach_set('value',src)
    a=me.attributes.new('hl','FLOAT','POINT')
    a=o.modifiers.new('Arm','ARMATURE'); a.object=rig; a.use_deform_preserve_volume=True
    if thick:
        s=o.modifiers.new('Sol','SOLIDIFY'); s.thickness=thick; s.offset=1
    if subsurf:
        s=o.modifiers.new('Sub','SUBSURF'); s.levels=subsurf; s.render_levels=subsurf
    return o
def sub(fsel,co):
    vs=sorted({v for f in fsel for v in f}); mp={v:i for i,v in enumerate(vs)}
    return vs,[co[v] for v in vs],[tuple(mp[v] for v in f) for f in fsel]
def smooth_region(vs,fsel,c,it,lam=.5,pin=None):
    nb={v:set() for v in vs}
    for f in fsel:
        for a,b in zip(f,f[1:]+f[:1]): nb[a].add(b); nb[b].add(a)
    c={v:np.array(c[v]) for v in vs}
    for _ in range(it):
        c={v:(c[v] if (pin and v in pin) else c[v]*(1-lam)+lam*np.mean([c[u] for u in nb[v]],axis=0)) for v in vs}
    return c
skinc=(.50,.25,.15) if not F else (.56,.30,.19)
skin=material('Skin',skinc,.5,.12,hl=True,spec=.35)
top=material('Top',(.045,.05,.065) ,.85,hl=True,spec=.15,sheen=.1)
bot=material('Bottom',(.03,.033,.045),.8,hl=True,spec=.15,sheen=.1)
shoe=material('Shoe',(.75,.76,.78),.6); sole=material('Sole',(.92,.92,.92),.7)
hairm=material('Hair',(.035,.02,.012),.45,spec=.4)
brow=material('Brow',(.05,.03,.02),.8)
# ---------- body faces and regions
hip=J['upperleg01.L'][0]; knee=J['lowerleg01.L'][0]; ankle=J['foot.L'][0]; sh=J['upperarm01.L'][0]; neck=J['neck01'][0]
ub=J['spine02'][0]; 
waist=J['spine04'][0][2]+(.02 if not F else .0)
body=[f for f in faces if max(f)<13380]
cen=lambda f: np.mean([co[v] for v in f],axis=0)
armb={'upperarm01','upperarm02','lowerarm01','lowerarm02','wrist'}
def armw(v): return sum(x for b,x in W[v].items() if b.split('.')[0] in armb or b.startswith(('finger','metacarpal')))
def legt(p): return (hip[2]-p[2])/(hip[2]-knee[2])
tights=[f for f in faces if min(f)>=15328 and max(f)<18002]
# shorts / leggings
leg_end=.62 if not F else .62
inshort=lambda f: cen(f)[2]<waist and legt(cen(f))<leg_end and np.mean([armw(v) for v in f])<.3
# top: tank / sports top
if F: top_lo=J['spine03'][0][2]+.035
else: top_lo=waist-.045
def intop(f):
    c=cen(f); a=np.mean([armw(v) for v in f])
    x=abs(c[0]); z=c[2]
    if a>.32 or z<top_lo: return False
    shx=sh[0]
    if z>sh[2]-.02:   # straps
        lim=neck[2]-.055-(.0 if c[1]>0 else .02)
        if x<.055 : return False
        return x<shx-.035
    front=c[1]<co[:13380,1].mean()
    neckline=sh[2]-(.045 if front else .0)
    if x<.075 and z>neckline: return False
    return x<shx+.02
def g_short(p):
    return min(waist-p[2],(leg_end-legt(p))*.45)
neckz=sh[2]+.045
def g_top(p):
    x=abs(p[0]); z=p[2]; q=min(1,max(0,(p[1]-(sh[1]-.02))/.05)); q=q*q*(3-2*q)
    dep=(.105 if F else .085)*(1-q)+(.075 if F else .05)*q
    rx=.078
    k=max(0,neckz-z)/dep
    neckc=(math.sqrt((x/rx)**2+k*k)-1)*rx if z<neckz else x-rx
    lim=sh[0]-(.05 if F else .042)
    t=min(1,max(0,(z-(sh[2]-.115))/.10)); wide=sh[0]+(.05 if F else .02)
    arm=(wide+(lim-wide)*math.sqrt(t))-x
    return min(z-top_lo,neckc,arm)
ymid=co[:13380,1].mean()+.0
import bmesh
def cut(o,g):
    """Trim a mesh to g(p)>=0, splitting edges so the border is smooth."""
    bm=bmesh.new(); bm.from_mesh(o.data)
    val={v:g(v.co) for v in bm.verts}; new=set()
    bmesh.ops.triangulate(bm,faces=[f for f in bm.faces if min(val[v] for v in f.verts)<0<max(val[v] for v in f.verts)])
    for e in list(bm.edges):
        a,b=e.verts
        if a not in val or b not in val: continue
        ga,gb=val[a],val[b]
        if ga*gb<0:
            ne,nv=bmesh.utils.edge_split(e,a,ga/(ga-gb)); val[nv]=0.0; new.add(nv)
    for f in list(bm.faces):
        nv=[v for v in f.verts if v in new]
        if len(nv)==2:
            try: bmesh.utils.face_split(f,nv[0],nv[1])
            except ValueError: pass
    dead=[f for f in bm.faces if sum(val[v] for v in f.verts)/len(f.verts)<0 and min(val[v] for v in f.verts)<-1e-6]
    bmesh.ops.delete(bm,geom=dead,context='FACES'); 
    bmesh.ops.delete(bm,geom=[v for v in bm.verts if not v.link_faces],context='VERTS')
    bm.to_mesh(o.data); bm.free()
def garment(name,sel,src,off,mat,it,thick,g):
    fs=[f for f in src if sel(f)]
    vs,_,ff=sub(fs,co)
    c=smooth_region(vs,fs,co,it); vv=[c[v] for v in vs]
    o=make(name,vv,ff,[W[v] for v in vs],[mat],src=vs,subsurf=1)
    nn=np.array([v.normal for v in o.data.vertices])
    for i,v in enumerate(o.data.vertices): v.co=Vector(vv[i]+nn[i]*off)
    sb=o.modifiers['Sub']; sb.levels=2; am=o.modifiers['Arm']; am.show_viewport=False
    dg=bpy.context.evaluated_depsgraph_get(); dg.update(); nm=bpy.data.meshes.new_from_object(o.evaluated_get(dg),preserve_all_data_layers=True,depsgraph=dg)
    o.modifiers.remove(sb); am.show_viewport=True; o.data=nm; cut(o,g)
    s=o.modifiers.new('Sol','SOLIDIFY'); s.thickness=thick; s.offset=1
    o.modifiers.move(len(o.modifiers)-1,1)
    return o,fs
arm_mean=lambda f: np.mean([armw(v) for v in f])
bodybot,fb=garment('Bottom',lambda f: cen(f)[2]<waist+.05 and legt(cen(f))<leg_end+.2 and arm_mean(f)<.3,tights,.004,bot,3,.003,g_short)
bodytop,ft0=garment('Top',lambda f: top_lo-.05<cen(f)[2]<neckz+.05 and arm_mean(f)<.75 and abs(cen(f)[0])<sh[0]+.06,body,.005,top,4,.003,g_top)
ft=[f for f in ft0 if min(g_top(co[v]) for v in f)>.018]
# body without what is under clothes (inset so edges stay covered)
def under(f):
    c=cen(f)
    if np.mean([armw(v) for v in f])<.3 and c[2]<waist-.035 and legt(c)<leg_end-.12: return True
    return False
topset=set(ft); vt={v for f in ft for v in f}
edgecount={}
for f in ft:
    for a,b in zip(f,f[1:]+f[:1]): edgecount[frozenset((a,b))]=edgecount.get(frozenset((a,b)),0)+1
border={v for e,k in edgecount.items() if k==1 for v in e}
ring={v for f in ft if any(u in border for u in f) for v in f}
shoez=ankle[2]+.0
def keep(f):
    if under(f): return False
    if f in topset: return False
    if cen(f)[2]<ankle[2]-.012: return False     # inside the shoe
    return True
bf=[f for f in body if keep(f)]
vs,vv,ff=sub(bf,co)
bodyo=make('Body',vv,ff,[W[v] for v in vs],[skin],src=vs)
# eyes
ew=material('EyeWhite',(.8,.78,.76),.25); iris=material('Iris',(.12,.06,.03),.2); pup=material('Pupil',(.005,.005,.005),.1)
ef=[f for f in faces if min(f)>=14598 and max(f)<14742]
vs,vv,ff=sub(ef,co); vv=np.array(vv)
idx=[]
cs=[vv[[i for i,v in enumerate(vs) if (v<14670)==s]] for s in (True,False)]
cc=[(c.min(0)+c.max(0))/2 for c in cs]; fr=[c[:,1].min() for c in cs]
for f in ff:
    p=vv[list(f)].mean(0); s=0 if vs[f[0]]<14670 else 1
    r=math.hypot(p[0]-cc[s][0],p[2]-cc[s][2]); front=p[1]<cc[s][1]
    idx.append(2 if front and r<.0032 else 1 if front and r<.0068 else 0)
make('Eyes',vv,ff,[{'head':1} for v in vs],[ew,iris,pup],matidx=idx,subsurf=1)
# lashes
lf=[f for f in faces if (min(f)>=14742 and max(f)<14992 and not(14760<=min(f)<14742))]
vs,vv,ff=sub(lf,co)
if ff: make('Lashes',vv,ff,[{'head':1} for v in vs],[brow],subsurf=0)
# ---------- shoes: lofted sections around the foot
for side in 'LR':
    sg=1 if side=='L' else -1
    fv=[i for i in range(13380) if sum(x for b,x in W[i].items() if b.endswith('.'+side) and b.startswith(('foot','toe')))>.45 and co[i][0]*sg>0]
    P=co[fv]; an=J['foot.'+side][0]
    toe=P[P[:,1].argmin()]; heel=P[P[:,1].argmax()]
    ax=np.array([J['toe2-1.'+side][0][0]-an[0],J['toe2-1.'+side][0][1]-an[1],0]); ax/=np.linalg.norm(ax)
    lat=np.array([-ax[1],ax[0],0])
    u=(P-an)@ax; w=(P-an)@lat; z=P[:,2]
    u0,u1=u.min()-.008,u.max()+.012; N=22; K=28
    verts=[];wts=[];gm=0.0
    secs=[]
    for i in range(N):
        t=i/(N-1); uu=u0+(u1-u0)*(.5-.5*math.cos(math.pi*t))
        s=(u>uu-.018)&(u<uu+.018)
        if s.sum()<3: s=np.abs(u-uu)<.03
        wl,wh=w[s].min()-.005,w[s].max()+.005; zh=min(z[s].max(),an[2]+.02)+.006
        secs.append([uu,wl,wh,zh])
    secs=np.array(secs)
    for _ in range(2): secs[1:-1,1:]=.25*secs[:-2,1:]+.5*secs[1:-1,1:]+.25*secs[2:,1:]
    fc=[]
    for i,(uu,wl,wh,zh) in enumerate(secs):
        e=min(1,(i+.0)/2.2,(N-1-i)/3.0); e=math.sqrt(max(0,1-(1-e)**2)); e=max(e,.02)
        cw=(wl+wh)/2; hw=(wh-wl)/2*(.35+.65*e); H=max(.045,zh)*(.55+.45*e)
        for k in range(K):
            a=2*math.pi*k/K; c_,s_=math.cos(a),math.sin(a); p=2/2.8 if s_>0 else 2/7
            x=math.copysign(abs(c_)**(2/2.6 if s_>0 else 2/7),c_)*hw; zz=H/2+math.copysign(abs(s_)**p,s_)*H/2
            pos=an+ax*uu+lat*(cw+x); pos=np.array([pos[0],pos[1],zz-.002]); verts.append(pos)
            ball=(J['toe2-1.'+side][0]-an)@ax; f=min(1,max(0,(uu-ball+.02)/.04)); wts.append({'foot.'+side:1-f,'toe2-1.'+side:f})
    for i in range(N-1):
        for k in range(K):
            a,b=i*K+k,i*K+(k+1)%K; fc.append((a,b,b+K,a+K) if side=='L' else (a,a+K,b+K,b))
    fc.append(tuple(range(K))[::-1]); fc.append(tuple((N-1)*K+k for k in range(K)))
    mi=[1 if np.mean([verts[v][2] for v in f])<.024 else 0 for f in fc]
    o=make('Shoe'+side,verts,fc,wts,[shoe,sole],matidx=mi)
    import bmesh; bm=bmesh.new(); bm.from_mesh(o.data); bmesh.ops.recalc_face_normals(bm,faces=bm.faces); bm.to_mesh(o.data); bm.free()
    # sock/collar: ring of leg skin just above, as a tube
    lv=[f for f in body if ankle[2]-.03<cen(f)[2]<ankle[2]+.05 and cen(f)[0]*sg>0]
    vs,vv,ff=sub(lv,co); vv=np.array(vv); nn=nrm[vs]
    make('Sock'+side,vv+nn*.004,ff,[W[v] for v in vs],[sole],src=vs)
# ---------- hair: strands rigid to the head
random.seed(3)
hf=[f for f in body if all(v in scalp for v in f)]
print('scalp faces',len(hf))
hc=(co[list(scalp)].min(0)+co[list(scalp)].max(0))/2
zt=co[list(scalp),2].max()
bun=np.array([0,co[list(scalp),1].max()+.022,hc[2]+.045])
def rnd(f):
    p=[co[v] for v in f]; q=[nrm[v] for v in f]
    if len(f)==4:
        a,b=random.random(),random.random(); w=[(1-a)*(1-b),a*(1-b),a*b,(1-a)*b]
    else: w=[1/len(f)]*len(f)
    x=sum(wi*pi for wi,pi in zip(w,p)); y=sum(wi*qi for wi,qi in zip(w,q)); return x,y/np.linalg.norm(y)
ar=[np.linalg.norm(np.cross(co[f[1]]-co[f[0]],co[f[-1]]-co[f[0]])) for f in hf]
strands=[]
NS=26000 if not F else 22000
rad=np.linalg.norm(co[list(scalp)]-hc,axis=1).mean()
tree=kdtree.KDTree(len(body)*1); 
for i in range(13380): tree.insert(co[i],i) if i<len(body) else None
tree.balance()
def out(p,c):  # keep a point at least c above the scalp
    q,i,dst=tree.find(Vector(p)); dd=(np.array(p)-co[i])@nrm[i]
    return p+nrm[i]*max(0,c-dd)
for f in random.choices(hf,weights=ar,k=NS):
    x,y=rnd(f)
    pts=[x-y*.002]
    if not F:
        up=max(0,min(1,(x[2]-hc[2]+.01)/(zt-hc[2]))); L=(.004+.017*up**1.1)*random.uniform(.75,1.15)
        comb=np.array([.25*(1 if x[0]>-.02 else -1)*.6,.55 if x[2]<zt-.03 else -.0+.3,-.35*(1-up)])
        dr=y*1.0+comb*.9+np.random.randn(3)*.22
        dr/=np.linalg.norm(dr); p=x
        for s in range(3):
            p=p+dr*L/3; dr=dr+comb*.25+np.array([0,0,-.1]); dr/=np.linalg.norm(dr); p=out(p,.002); pts.append(p.copy())
    else:
        lift=.004+.006*random.random()
        for s in range(1,8):
            t=s/7; p=x*(1-t)+bun*t; v=p-hc; r=np.linalg.norm(x-hc)*(1-t)+np.linalg.norm(bun-hc)*t
            p=hc+v/np.linalg.norm(v)*r; p=out(p,lift*(1 if s<7 else .5)); pts.append(p)
    while len(pts)<(4 if not F else 8): pts.append(pts[-1])
    strands.append(pts)
if F:
    for _ in range(9000):   # bun
        a=random.gauss(0,1);b=random.gauss(0,1);c=random.gauss(0,1); v=np.array([a,b,c]);v/=np.linalg.norm(v)
        t=np.cross(v,np.random.randn(3)); t/=np.linalg.norm(t); R=.032*random.uniform(.93,1.02); cb=bun+np.array([0,.014,0])
        strands.append([cb+R*(v*math.cos(s*.28)+t*math.sin(s*.28)) for s in range(8)])
cu=bpy.data.hair_curves.new('Hair'); per=len(strands[0]); cu.add_curves([per]*len(strands))
P=np.array(strands).reshape(-1,3); cu.position_data.foreach_set('vector',P.ravel())
ra=cu.attributes.get('radius') or cu.attributes.new('radius','FLOAT','POINT')
ra.data.foreach_set('value',np.tile(np.linspace(.00045,.0002,per),len(strands)))
cu.materials.append(hairm)
ho=bpy.data.objects.new('Hair',cu); bpy.context.collection.objects.link(ho)
# scalp cap under the strands
vs,vv,ff=sub(hf,co); cap=make('Cap',np.array(vv)+nrm[vs]*.0012,ff,[{'head':1} for v in vs],[hairm],subsurf=1)
# brows: short strands
bs=[]
for sg in (1,-1):
    e=cc[0] if (cc[0][0]*sg>0) else cc[1]
    for _ in range(420):
        t=random.random(); x=e[0]+sg*(-.017+.040*t); z=e[2]+.0185+.0075*math.sin(math.pi*min(1,t*.85+.1))+random.uniform(-.0022,.0022)*(1-t*.6)
        q,i,_d=tree.find(Vector((x,fr[0]-.004,z)))
        # project on face front by nearest in xz
        cand=[j for j in range(13380) if abs(co[j][0]-x)<.012 and abs(co[j][2]-z)<.012 and co[j][1]<e[1]] if False else None
        bs.append((x,z,sg,t))
from mathutils.bvhtree import BVHTree
bvh=BVHTree.FromPolygons([tuple(c) for c in co[:13380]],body)
st=[]
for x,z,sg,t in bs:
    loc,no,_,_=bvh.ray_cast(Vector((x,-1,z)),Vector((0,1,0)))
    if loc is None: continue
    a=np.array(loc)+np.array(no)*.0004; dv=np.array([sg*.006,-.0008,.0035*(1-1.5*t)])
    st.append([a,a+dv*.5+np.array(no)*.0006,a+dv])
cb=bpy.data.hair_curves.new('Brows'); cb.add_curves([3]*len(st)); cb.position_data.foreach_set('vector',np.array(st).ravel())
ra=cb.attributes.get('radius') or cb.attributes.new('radius','FLOAT','POINT'); ra.data.foreach_set('value',np.tile([.0003,.00028,.0001],len(st)))
cb.materials.append(brow); bo=bpy.data.objects.new('Brows',cb); bpy.context.collection.objects.link(bo)
for o in (ho,bo):
    o.parent=rig; o.parent_type='BONE'; o.parent_bone='head'
    b=rig.data.bones['head']; o.matrix_parent_inverse=(rig.matrix_world@b.matrix_local@Matrix.Translation((0,b.length,0))).inverted()
bpy.data.objects.remove(h)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(WORK,sex+'.blend'))
