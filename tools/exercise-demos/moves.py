"""Movements that run through several stages (jumps, lifts, running), stretches, and small equipment.
A class with lift='cycle' gets u from 0 to 1 once through (reps times a clip); its body follows keys at given moments."""
from kit import *
from free import CAM
from stations import nape,tower,haul
import bisect
def keys(tab,loop=True):
    """tab: [(u, {name: value})]; a name may be missing at some moments. Returns f(name,u): smooth, without overshoot"""
    names={n for _,d in tab for n in d}; T={}
    for n in names:
        q=[(u,d[n]) for u,d in tab if n in d]; q=[(u-1,v) for u,v in q[-3:]]+q+[(u+1,v) for u,v in q[:3]] if loop else q; x=[a for a,_ in q]; y=[b for _,b in q]
        h=[b-a for a,b in zip(x,x[1:])]; d=[(b-a)/k for a,b,k in zip(y,y[1:],h)]; m=[0.]+[0. if a*b<=0 else (h0+h1)*3/((2*h1+h0)/a+(h1+2*h0)/b) for a,b,h0,h1 in zip(d,d[1:],h,h[1:])]+[0.]
        T[n]=(x,y,h,m)
    def f(n,u):
        x,y,h,m=T[n]; i=min(len(h)-1,max(0,bisect.bisect_right(x,u)-1)); s=(u-x[i])/h[i]; s2,s3=s*s,s*s*s
        return y[i]*(2*s3-3*s2+1)+h[i]*m[i]*(s3-2*s2+s)+y[i+1]*(3*s2-2*s3)+h[i]*m[i+1]*(s3-s2)
    return staticmethod(f)
def size(F): return (F.thigh+F.shin)/.862
def foot(F,x,y,z=0,pitch=0,toe=8):
    """y: where the ankle is when the foot is flat; z: height of the sole; pitch: heel up, turning over the ball of the foot"""
    fR=rot(Z,toe)@rot(X,pitch); B=V((x,y+F.ball.y-F.ankle.y,F.ball.z+z)); return dict(ankle=B+fR@(F.ankle-F.ball),footR=fR,toeR=rot(Z,toe) if pitch>0 and z<.02 else fR)
def swingarm(F,p,a,el,out=.12):
    """an arm swinging at the side: a is the upper arm's angle (90 forward), el the bend of the elbow"""
    fk(F,p,sag(a,out),sag(a+el,out*.2-.1*min(1,el/90)),rot(X,-(a+el))@Y); p.update(REST); return p
_M=Matrix.Diagonal((-1,1,1))
def other(p,**k):
    """the right side of the same body, written as if it were a left side"""
    q=dict(p,**{n:_M@p[n]@_M for n in('pelvisR','chestR','headR') if n in p}); q['pelvis']=mirror(p['pelvis']); [q.pop(n,None) for n in('grip','wrist')]; q.update(k); return q
class Two:
    """left and right sides posed on their own"""
    def setup(s,F): measure(F); s.scene(F)
    def scene(s,F): pass
    def glow(s,u): return 1.
    def both(s,F,p,q):
        D=F.solve2(p,q); s.g=F.gripp.copy(); s.g2=mirror(F.other['gripp']); s.check=dict(knee=ang(F.hipp,F.kneep,p['ankle']),oleg=1000*F.other['legres'],oarm=1000*F.other['armres'],okn=ang(F.other['hipp'],F.other['kneep'],q['ankle'])); return D
    def gearpose(s,F,t): pass
class HipFlexorStretch(Two):
    """left foot in front, right knee on the mat; the hips slide forward and stay"""
    floor=-.012; prim=['quads']; sec=[]; cam=CAM(-64,10,.56,4.3,.02); lift='cycle'; only=-1
    K=keys([(0,dict(a=6)),(.30,dict(a=33)),(.72,dict(a=33)),(1,dict(a=6))],False)
    def glow(s,u): return .55+.45*(s.K('a',u)-6)/27
    def scene(s,F): gear.mat_floor(); F.only=s.only
    def pose(s,F,t):
        k=size(F); a=math.radians(s.K('a',t)+1.2*math.sin(4*math.pi*t)*(.3<t<.72)); k0=V((.10,.20*k,.062)); H=V((0,k0.y-F.thigh*math.sin(a),k0.z+F.thigh*math.cos(a)))
        yf=k0.y-F.thigh*math.sin(math.radians(33))-F.thigh*.93; p=dict(pelvis=H,pelvisR=rot(X,-2),chestR=rot(X,-5),headR=rot(X,-2),knee=V((.12,-1,.6)),**foot(F,.12,yf,0,0,4))
        h=V((F.hip.x+.075,-.035,.105)); p.update(wrist=H+h,hd=nrm(-.42,-.78,-.42),hl=nrm(.35,-.55,.75),elbow=V((1,.75,-.1)),curl=(24,30,20),thumb=REST['thumb'])
        q=other(p,ankle=k0+V((0,F.shin*.99,.012)),footR=rot(X,84),toeR=rot(X,84),knee=V((0,-1,-.5)),wrist=mirror(H)+h); return s.both(F,p,q)
class BoxJump(Two):
    prim=['quads','glutes']; sec=['calves','hamstrings']; cam=CAM(66,9,1.02,6.1,-.38); lift='cycle'; n=96; box=.42
    K=keys([(0,dict(y=0,h=.985,ln=2,a=4,el=12,f=0,z=0,p=0,f2=0,z2=0,p2=0)),(.05,dict(y=0,h=.985,ln=2,a=4,p=0)),(.17,dict(y=.17,h=.66,ln=44,a=-52,el=18,f=0,z=0,p=0,f2=0,z2=0)),(.25,dict(y=-.07,h=1.10,ln=8,a=52,el=40,f=0,z=0,p=48,f2=0,z2=0)),
        (.33,dict(y=-.36,h=1.27,ln=20,a=112,el=55,f=-.32,z=.50,p=22,f2=-.32,z2=.50)),(.41,dict(y=-.60,h=1.16,ln=36,a=74,el=40,f=-.80,z=.42,p=0,f2=-.80,z2=.42)),(.46,dict(y=-.63,h=1.08,ln=40,a=50,el=30,f=-.80,z=.42,f2=-.80,z2=.42)),(.58,dict(y=-.80,h=1.405,ln=2,a=4,el=12)),(.66,dict(y=-.80,h=1.405,ln=2,a=4,el=12,f2=-.80,z2=.42,p2=0)),
        (.76,dict(y=-.52,h=1.24,ln=16,a=14,el=22,f2=-.34,z2=.50,p2=14)),(.85,dict(y=-.17,h=.95,ln=16,a=16,el=26,f=-.80,z=.42,p=0,f2=0,z2=0,p2=0)),(.92,dict(y=-.03,h=.95,ln=8,f=-.32,z=.50,p=34,f2=0,z2=0)),(.985,dict(y=0,h=.985,ln=2,a=4,el=12,f=0,z=0,p=0)),(1,dict(y=0,h=.985,ln=2,a=4,el=12,f=0,z=0,p=0,f2=0,z2=0,p2=0))],False)
    G=keys([(0,dict(g=.5)),(.1,dict(g=.6)),(.18,dict(g=1)),(.27,dict(g=1)),(.35,dict(g=.6)),(.44,dict(g=.95)),(.6,dict(g=.5)),(1,dict(g=.5))],False)
    def glow(s,u): return s.G('g',u)
    def scene(s,F):
        k=size(F); w=gear.mat('Wood',(.50,.33,.17),.6); h=s.box*k; c=-.86*k-.03; gear.box((0,c,h/2),(.62,.56*k,h),w,None,.008); [gear.box((0,c+e*.281*k,h*.62),(.16,.006,.045),RB(),None,.002) for e in(1,-1)]
    def pose(s,F,t):
        k=size(F); K=lambda n:s.K(n,t); L=(F.thigh+F.shin)*.9985; b1=K('p') if t<.7 else K('p'); two=t>=.66
        H=V((0,K('y')*k+F.ankle.y+(-.0),F.ankle.z+K('h')*L*(1 if K('h')<1 else 1))); ln=K('ln')
        # heights above the floor are measured in leg lengths, the box in metres
        p=dict(pelvis=H,pelvisR=rot(X,ln*.85),chestR=rot(X,ln),headR=rot(X,ln*.35),knee=V((.16,-1,.1)),clav=(0,0),**foot(F,.12,F.ankle.y+K('f')*k,K('z')*k,K('p')))
        fit(F,p); q=other(p,**foot(F,.12,F.ankle.y+K('f2')*k,K('z2')*k,K('p2') if two else K('p'))); swingarm(F,p,K('a'),K('el')); swingarm(F,q,K('a')-(10*math.sin(math.pi*clamp((t-.7)/.28)) if two else 0),K('el')); return s.both(F,p,q)
def RB(): return gear.RUB()
def fit(F,p):
    """lowers the hips when a leg would not reach its foot"""
    H=p['pelvis']+p['pelvisR']@V((F.hip.x,0,0)); A=p['ankle']; r=(F.thigh+F.shin)*.9985; dx=math.hypot(H.x-A.x,H.y-A.y)
    if (H-A).length>r and H.z>A.z: p['pelvis']=p['pelvis']-Z*(H.z-A.z-math.sqrt(max(.01,r*r-dx*dx)))
class HangClean(BB,Two):
    prim=['quads','glutes']; sec=['neck_traps','calves','hamstrings']; cam=CAM(58,8,.92,5.9,-.05); lift='cycle'; n=96
    # y, h: hips; ln: trunk; p: heels; by, bz: bar from the shoulder; ha: hand (0 down, -90 back, -130 up and back); ex, ey, ez: where the elbow points
    K=keys([(0,dict(y=.0,h=.985,ln=3,p=0,by=-.13,bz=-1,ha=0,ex=.7,ey=.5,ez=-.2,up=0)),(.05,dict(y=0,h=.985,ln=3,p=0,by=-.13,bz=-1)),(.17,dict(y=.15,h=.88,ln=46,p=0,by=-.02,bz=-1,ha=0,ex=.7,ey=.5,ez=-.2,up=0)),(.27,dict(y=-.02,h=1.0,ln=-4,p=36,by=-.15,bz=-.93,ha=0,ex=1,ey=.1,ez=.2,up=7.5)),
        (.32,dict(y=.0,h=.93,ln=0,p=18,by=-.21,bz=-.38,ha=-4,ex=1,ey=.0,ez=.55,up=7)),(.37,dict(y=.08,h=.78,ln=8,p=0,by=-.17,bz=-.04,ha=-95,ex=1,ey=-.7,ez=-.35,up=5)),(.41,dict(y=.14,h=.66,ln=15,p=0,by=-.075,bz=.045,ha=-128,ex=.35,ey=-1,ez=-.4,up=5)),(.46,dict(y=.15,h=.63,ln=15,by=-.075,bz=.045,ha=-128,ex=.35,ey=-1,ez=-.4)),(.60,dict(y=0,h=.985,ln=0,p=0,by=-.075,bz=.045,ha=-128)),(.70,dict(y=0,h=.985,ln=0,by=-.075,bz=.045,ha=-128,ex=.35,ey=-1,ez=-.4,up=5)),
        (.77,dict(y=.02,h=.965,ln=-1,by=-.19,bz=-.10,ha=-85,ex=1,ey=-.6,ez=-.3,up=5)),(.83,dict(y=.03,h=.95,ln=2,by=-.20,bz=-.45,ha=-4,ex=1,ey=.1,ez=.3,up=4)),(.90,dict(y=.05,h=.94,ln=12,by=-.14,bz=-1,ha=0,ex=.7,ey=.5,ez=-.2,up=0)),(1,dict(y=0,h=.985,ln=3,p=0,by=-.13,bz=-1,ha=0,ex=.7,ey=.5,ez=-.2,up=0))],False)
    G=keys([(0,dict(g=.5)),(.16,dict(g=.7)),(.24,dict(g=1)),(.30,dict(g=1)),(.37,dict(g=.6)),(.46,dict(g=.9)),(.56,dict(g=1)),(.66,dict(g=.5)),(1,dict(g=.5))],False)
    def glow(s,u): return s.G('g',u)
    def setup(s,F): BB.setup(s,F); measure(F)
    def pose(s,F,t):
        k=size(F); K=lambda n:s.K(n,t); L=(F.thigh+F.shin)*.9985; ln=K('ln'); x=.13
        p=dict(pelvis=V((0,F.ankle.y+K('y')*k,F.ankle.z+K('h')*L)),pelvisR=rot(X,ln*.85),chestR=rot(X,ln),headR=rot(X,ln*.35),knee=V((.30,-1,.1)),clav=(K('up'),0),**foot(F,x,F.ankle.y,0,max(0,K('p')),14)); fit(F,p)
        S=shoulder(F,p); gx=F.sh.x+.055; R=reach(F)*.975; dy=K('by')*k; down=math.sqrt(R*R-(gx-S.x)**2-dy*dy); f=K('bz'); g=V((gx,S.y+dy,S.z+(f*down if f<0 else f)))
        h=K('ha'); hd=sag(h); p.update(grip=g,hl=X,hd=hd,elbow=V((K('ex'),K('ey'),K('ez'))),curl=FLAT if h>-60 else (40,66,44),r=.014)
        if h<-8:   # the bar comes to rest on the shoulders, the hands open under it as in a front squat
            F.solve(p); p.pop('grip'); w=clamp((-h-60)/60); w=w*w*(3-2*w); R=p['chestR']; p['wrist']=F.wrp.lerp(F.chest@V((F.sh.x+.055,F.sh.y-.150,F.sh.z+.012)),w); p['hd']=hd.lerp(R@nrm(-.05,.80,.60),w).normalized(); p['elbow']=p['elbow'].lerp(R@V((.30,-1,-.45)),w); ease(F,p,52,.06)
        D=BB.done(s,F,p); s.barp=V((0,g.y,g.z)); return D
def kettlebell(r=.085):
    e=gear.empty('Kettlebell'); rb,st=RB(),gear.STEEL(); bpy.ops.mesh.primitive_uv_sphere_add(segments=48,ring_count=32,radius=r,location=(0,0,-.125)); o=bpy.context.object; o.data.materials.append(rb); o.parent=e
    for p in o.data.polygons: p.use_smooth=True
    pts=[(-.062,-.072),(-.062,-.028),(-.040,-.002),(.040,-.002),(.062,-.028),(.062,-.072)]
    for a,b in zip(pts,pts[1:]): gear.cyl((a[0],0,a[1]),(b[0],0,b[1]),.0155,rb,e)
    for a in pts[1:-1]: bpy.ops.mesh.primitive_uv_sphere_add(radius=.0155,location=(a[0],0,a[1])); o=bpy.context.object; o.data.materials.append(rb); o.parent=e
    gear.cyl((0,-r*.99,-.125),(0,-r*1.012,-.125),.040,gear.ACC(),e,0,48); return e
class KettlebellSwing(Two):
    """the left hand swings the bell, from between the thighs to the height of the chest"""
    prim=['hamstrings','glutes']; sec=['lower_back','calves']; cam=CAM(108,9,.84,5.0,-.12); lift='first'
    def scene(s,F): s.kb=kettlebell()
    def pose(s,F,t):
        k=size(F); L=(F.thigh+F.shin)*.9985; e=1-(1-t)**1.6; ln=lerp(60,-3,e)
        p=dict(pelvis=V((0,F.ankle.y+lerp(.24,-.01,e)*k,F.ankle.z+lerp(.80,.98,e)*L)),pelvisR=rot(X,ln*.92),chestR=rot(X,ln),headR=rot(X,ln*.45),knee=V((.35,-1,.1)),clav=(0,lerp(6,2,t)),**foot(F,.21,F.ankle.y,0,0,16)); fit(F,p); q=other(p)
        S=shoulder(F,p); a=lerp(-30,86,t); d=V((-S.x*.80/F.arm,-math.sin(math.radians(a)),-math.cos(math.radians(a)))).normalized(); fk(F,p,(d+V((.05,0,0))).normalized(),(d-V((.03,0,0))).normalized(),X)
        swingarm(F,q,lerp(-8,14,t)+ln*.12,lerp(14,20,t),.50); D=s.both(F,p,q); s.d=(D['wrist.L'].to_3x3()@F.hd).normalized(); s.D=D; return D
    def gearpose(s,F,t):
        ax=(s.D['wrist.L'].to_3x3()@F.hl).normalized(); z=-(s.d-ax*s.d.dot(ax)).normalized(); s.kb.matrix_world=Matrix.Translation(s.g)@Matrix((ax,z.cross(ax),z)).transposed().to_4x4()
class BandPullApart(Bare):
    prim=['rear_delts']; sec=['mid_back','neck_traps']; cam=CAM(146,16,1.04,4.3,-.10); lift='first'
    def scene(s,F): measure(F); a=gear.mat('Band',(.62,.10,.07),.5); s.b=gear.rod(.011,a); s.e=[gear.rod(.0125,a) for _ in(0,1)]
    def pose(s,F,t):
        p=stand(F); p['clav']=(0,lerp(8,-12,t)); a=math.radians(lerp(7,77,t)); u=V((math.sin(a),-math.cos(a),.0)); u2=V((math.sin(a-.06),-math.cos(a-.06),.02)); fk(F,p,u,u2,V((0,0,-1)),r=.010); D=s.done(F,p); s.g=F.gripp.copy(); s.ax=(D['wrist.L'].to_3x3()@F.hl).normalized(); return D
    def move(s,F,t):
        gear.stretch(s.b,s.g-s.ax*.052,mirror(s.g-s.ax*.052))
        for i,m in((0,lambda v:v),(1,mirror)): gear.stretch(s.e[i],m(s.g-s.ax*.056),m(s.g+s.ax*.12))
class BallCrunch(Bare):
    prim=['abs']; sec=['obliques']; cam=CAM(72,8,.50,5.0,-.05); lift='first'
    def scene(s,F):
        measure(F); s.r=.30*size(F); bpy.ops.mesh.primitive_uv_sphere_add(segments=96,ring_count=64,radius=s.r,location=(0,0,s.r)); o=bpy.context.object; o.data.materials.append(gear.mat('Ball',(.13,.27,.62),.38))
        for f in o.data.polygons: f.use_smooth=True
    def pose(s,F,t):
        k=size(F); a=math.radians(31); d=s.r+F.back-F.hip.y+.004; H=V((0,-d*math.sin(a),s.r+d*math.cos(a)-.012)); p=dict(pelvis=H,pelvisR=rot(X,-74),chestR=rot(X,lerp(-101,-58,t)),headR=rot(X,lerp(-94,-46,t)),knee=V((.10,-1,.8)),clav=(4,0),**foot(F,.17,H.y-F.thigh*.98,0,0,8)); nape(F,p); return s.done(F,p)
class TreadmillRun(Two):
    prim=['quads']; sec=['calves','glutes','hamstrings']; cam=CAM(68,7,1.06,6.0,-.10); lift='cycle'; reps=4; top=.17; hip=(.955,.022); ln=8; low=.13; arm=(-8,34,92,14)   # hips: height and bounce; arm: middle, swing, elbow, its swing
    # one stride of one leg: y of the foot from the hips, z of the sole, p of the heel
    K=keys([(0,dict(y=-.25,z=0,p=-4)),(.05,dict(y=-.165,z=0,p=0)),(.20,dict(y=.09,z=0,p=8)),(.32,dict(y=.294,z=0,p=46)),(.42,dict(y=.43,z=.17,p=82)),(.56,dict(y=.30,z=.36,p=88)),(.72,dict(y=-.08,z=.27,p=48)),(.88,dict(y=-.36,z=.12,p=4)),(1,dict(y=-.25,z=0,p=-4))],False)
    speed=1.70
    def scene(s,F):
        k=size(F); fr,rb,st=gear.FRAME(),RB(),gear.STEEL(); s.k=k; h=s.top; gear.box((0,.02,h/2-.015),(.74,1.72,h-.05),fr,None,.03); gear.box((0,.05,h-.02),(.50,1.62,.038),gear.mat('Belt',(.05,.055,.065),.8),None,.004); s.st=[gear.box((0,0,0),(.46,.018,.003),gear.mat('Line',(.22,.24,.28),.8),None,.001) for _ in range(4)]
        for e in(1,-1): gear.stretch(gear.rod(.028,fr),(e*.34,-.70,.10),(e*.34,-.86,1.16*k+.10)); gear.stretch(gear.rod(.017,rb),(e*.34,-.84,1.02*k+.10),(e*.34,-.60,.99*k+.10))
        gear.box((0,-.87,1.20*k+.10),(.74,.07,.24),fr,None,.03,rot(X,-24)); gear.box((0,-.830,1.215*k+.10),(.40,.012,.14),gear.ACC(),None,.006,rot(X,-24))
    def leg(s,F,u): K=lambda n:s.K(n,u%1); return foot(F,.075,K('y')*s.k,K('z')*s.k+s.top,K('p'),4)
    def pose(s,F,t):
        L=(F.thigh+F.shin)*.9985; b=math.cos(4*math.pi*(t-s.low)); H=V((0,0,s.top+F.ankle.z+L*(s.hip[0]-s.hip[1]*b))); w=9*math.sin(2*math.pi*(t+.12)); fl=s.leg(F,t); fr=s.leg(F,t+.5)
        if s.K('z',t)<.02: fl['toeR']=rot(Z,4)
        if s.K('z',(t+.5)%1)<.02: fr['toeR']=rot(Z,4)
        p=dict(pelvis=H,pelvisR=rot(Z,-w*.6)@rot(X,5),chestR=rot(X,s.ln)@rot(Z,w),headR=rot(X,3),knee=V((.03,-1,.35)),clav=(0,0),**fl); q=other(p,**fr); fit(F,p); m=other(p,**fr); fit(F,m); z=min(p['pelvis'].z,m['pelvis'].z); p['pelvis'].z=z; q=other(p,**fr)
        c=math.cos(2*math.pi*(t+.04)); m,sw,el,es=s.arm; swingarm(F,p,m-sw*c,el-es*c,.16); swingarm(F,q,m+sw*c,el+es*c,.16); [e.update(curl=(48,70,44)) for e in(p,q)]; return s.both(F,p,q)
    def gearpose(s,F,t):
        d=s.speed*s.k
        for i,o in enumerate(s.st): y=(i/4*d+t*d)%d-d/2; o.location=(0,.05+y,s.top-.0005 if abs(y)<.78 else .05)
class RussianTwist(Two):
    floor=-.012; prim=['abs','obliques']; sec=['lower_back']; cam=CAM(38,16,.40,4.0,-.12); lift='cycle'; hands=(.030,.012,(-.20,-.93,.10),(58,72,44))   # from the middle, one above the other, direction, fingers
    def scene(s,F): gear.mat_floor()
    def glow(s,u): return .72+.28*abs(math.sin(2*math.pi*u))
    def pose(s,F,t):
        k=size(F); w=46*math.sin(2*math.pi*t); w=w*(1.12-.12*abs(w)/46); H=V((0,.16*k,F.but-F.hip.y+.002)); H.z=.098*k+.004; A=V((.085,H.y-.60*k,.17*k)); fR=rot(X,-14)
        p=dict(pelvis=H,pelvisR=rot(X,-30)@rot(Z,w*.08),chestR=rot(X,-38)@rot(Z,w),headR=rot(X,-14)@rot(Z,w*.7),ankle=A,footR=fR,toeR=fR,knee=V((.03,-.4,1)),clav=(0,9)); F.solve(dict(p,wrist=V((.3,0,.8)),hd=-Z,hl=X,elbow=Y)); C=F.chest; R=C.to_3x3(); G=C@V((0,F.front-.235*k,F.sh.z-.27*k)); q=other(p)
        def hand(e,M,R,off): e.update(wrist=(M@G)+R@V((s.hands[0],.075,.0+off)),hd=R@nrm(*s.hands[2]),hl=R@nrm(.12,-.05,-1),elbow=R@V((.7,.55,-.6)),curl=s.hands[3],thumb=REST['thumb'])
        s.R=R; s.G=G; hand(p,Matrix.Identity(3),R,s.hands[1]); hand(q,_M,_M@R@_M,-s.hands[1]); return s.both(F,p,q)
class CrossPulldown(Two):
    """two single handles, each held by the opposite hand: arms crossed overhead, pulled down and out in an arc"""
    prim=['lats']; sec=['biceps','mid_back','rear_delts']; cam=CAM(146,11,1.14,6.1,-.16); lift='first'
    def scene(s,F):
        s.sz=SEATZ(F); gear.stool(s.sz,0); st,rb=gear.STEEL(),RB(); s.T=[tower(-.80,2.02,x=k*.72,arm=.36) for k in(-1,1)]   # the left hand holds the cable of the right tower
        s.han=[gear.rod(.015,rb) for _ in(0,1)]; s.ro=[gear.rod(.005,rb) for _ in range(4)]; s.pose(F,0); s.gearpose(F,0)
    def pose(s,F,t):
        p=seat(F,s.sz,0,lerp(-3,-10,t),x=.17); p['clav']=(lerp(13,-3,t),lerp(4,-7,t)); q=other(p)
        def way(a,m,b): return vslerp(a,m,t*2) if t<.5 else vslerp(m,b,t*2-1)
        for e,y,y2 in((p,-.80,-.72),(q,-.48,-.30)): fk(F,e,way(nrm(-.32,y,1),nrm(1,-.34,.12),nrm(.42,-.06,-1)),way(nrm(-.95,y2,1),nrm(.20,-.34,1),nrm(-.10,-.30,1)),X)
        D=s.both(F,p,q); s.ax=[(D['wrist.L'].to_3x3()@F.hl).normalized(),mirror(F.other['ax'])]; return D
    def gearpose(s,F,t):
        for i,g in((0,s.g),(1,s.g2)):
            a,b=g-s.ax[i]*.055,g+s.ax[i]*.055; T=s.T[i]; u=(T['pul']-g).normalized(); J=g+u*.13; gear.stretch(s.han[i],a,b); gear.stretch(s.ro[2*i],a,J); gear.stretch(s.ro[2*i+1],b,J); haul(T,J)
MOVES={'fedb:Full_Range-Of-Motion_Lat_Pulldown':CrossPulldown,'fedb:Kneeling_Hip_Flexor':HipFlexorStretch,'fedb:Front_Box_Jump':BoxJump,'fedb:Hang_Clean':HangClean,'fedb:One-Arm_Kettlebell_Swings':KettlebellSwing,'fedb:Band_Pull_Apart':BandPullApart,'fedb:Exercise_Ball_Crunch':BallCrunch,'fedb:Running_Treadmill':TreadmillRun,'fedb:Russian_Twist':RussianTwist}
