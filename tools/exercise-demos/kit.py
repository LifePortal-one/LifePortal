"""Shared building blocks for the exercise library: body positions, arms by direction, grips and gear holders."""
import math,bpy
from mathutils import Vector,Matrix
from pose import *
import gear
V=Vector
def lerp(a,b,t): return a+(b-a)*t
def clamp(t): return min(1,max(0,t))
def nrm(*a): return V(a).normalized()
def vslerp(a,b,t): return Matrix.Identity(3).to_quaternion().slerp(a.rotation_difference(b),t)@a
def sag(a,out=0.): r=math.radians(a); return V((out,-math.sin(r),-math.cos(r))).normalized()   # 0 down, 90 forward, 180 up
def measure(F):
    """surface depths of the figure at rest, relative to the joints"""
    if hasattr(F,'back'): return
    P=[o.matrix_world@v.co for o in bpy.data.objects if o.type=='MESH' and o.name[:4] in('Body','Top','Bott') for v in o.data.vertices]
    def rng(z,w): q=[v.y for v in P if abs(v.z-z)<.02 and abs(v.x)<w]; return min(q),max(q)
    F.front=rng(F.sh.z-.12,.13)[0]; F.back=rng(F.sh.z-.07,.12)[1]; F.but=rng(F.hip.z-.01,.14)[1]; F.belly=rng(F.sh.z-.28,.10)[0]; F.arm=F.ua+F.fa
FLAT=(68,92,55)
def reach(F): return F.arm+F.handlen*.84
def shoulder(F,p):
    """where the shoulder is for this body position"""
    F.solve(dict(p,wrist=V((.3,0,.8)),hd=-Z,hl=X,elbow=Y)); return F.shp.copy()
def fk(F,p,u,f,l,wr=0,curl=FLAT,r=.0145):
    """arms from the direction of the upper arm u and of the forearm f; l is the direction from thumb to little finger"""
    u=u.normalized(); f=f.normalized(); S=shoulder(F,p); e=S+u*F.ua; w=e+f*F.fa
    p.pop('grip',None); hd=f if not wr else rot(l,wr)@f
    p.update(wrist=w,hd=hd,hl=l,elbow=(e-(S+w)/2)+u*1e-4,r=r,curl=curl); return p
def bar(F,p,g,l,pole,ext=0,hd0=None,curl=FLAT,r=.014):
    """hands on a bar at g (left hand); the hand follows the forearm, tipped back by ext degrees"""
    p.pop('wrist',None); p.update(grip=V(g),hl=l,elbow=pole,curl=curl,r=r,hd=hd0 or Z)
    for _ in range(5):
        F.solve(p); v=(F.wrp-F.elp).normalized(); v=v-l*v.dot(l); p['hd']=rot(X,ext)@v.normalized()
    return p
def ease(F,p,most=48,palm=.075):
    """a wrist bent further back than looks right: turns the hand towards the forearm, the palm stays where it was"""
    q=p['wrist']+p['hd'].normalized()*palm
    for _ in range(8):
        F.solve(p); f=(F.wrp-F.elp).normalized(); h=p['hd'].normalized(); a=math.degrees(h.angle(f))
        if a<=most+.5: break
        h=vslerp(h,f,(a-most)/a); p.update(hd=h,wrist=q-h*palm)
    return p
# ---- body positions
def stand(F,x=.11,toe=8,lean=0,y=0,lift=0):
    A=V((x,F.ankle.y,F.ankle.z)); fR=rot(Z,toe); q={}
    if lift: B=V((x,F.ball.y,F.ball.z)); fR=rot(Z,toe)@rot(X,lift); A=B+fR@(F.ankle-F.ball); q['toeR']=rot(Z,toe)
    rc=(F.thigh+F.shin)*.9985; dx=F.hip.x-x
    return dict(q,pelvis=V((0,A.y-.01+y,A.z+math.sqrt(rc**2-dx**2-.01**2))),pelvisR=rot(X,lean*.4),chestR=rot(X,lean),headR=rot(X,lean*.6),ankle=A,footR=fR,knee=rot(Z,toe)@-Y)
def bent(F,K,lean,load,x=.13,toe=10,tilt=.88,head=.45,knee_out=0,wantz=None):
    """feet flat, knees at K degrees, trunk leaning; the hips move back until load(F) is over the middle of the foot.
    wantz(F): when given, lean is solved so that it returns 0"""
    A=V((x,F.ankle.y,F.ankle.z)); mid=A.y-.055; d=math.sqrt(F.thigh**2+F.shin**2-2*F.thigh*F.shin*math.cos(math.radians(K)))
    fR=rot(Z,toe); kd=rot(Z,toe+knee_out)@-Y
    def at(phi,ln):
        s=math.sin(math.radians(phi)); dy=d*s; dz=math.sqrt(max(.01,d*d-dy*dy-(x-F.hip.x)**2))
        return dict(pelvis=V((0,A.y+dy,A.z+dz)),pelvisR=rot(X,ln*tilt),chestR=rot(X,ln),headR=rot(X,ln*head),ankle=A,footR=fR,knee=kd)
    def bal(ln):
        a,b=-25,60
        for _ in range(16):
            m=(a+b)/2; p=at(m,ln); 
            if load(F,p)<mid: a=m
            else: b=m
        return p
    if wantz:
        a,b=-4,96
        for _ in range(14):
            lean=(a+b)/2; p=bal(lean)
            if wantz(F,p)>0: a=lean
            else: b=lean
    p=bal(lean); F.mid=mid; F.lean=lean; return p
def seat(F,z,y=0,lean=0,x=.15,knee=90,toe=8,out=.10):
    """sitting: z is the seat height, thighs about level, feet on the floor"""
    H=V((0,y,z+.095)); A=V((x,y-F.thigh*.97-(F.shin*math.cos(math.radians(knee))),F.ankle.z))
    return dict(pelvis=H,pelvisR=rot(X,lean),chestR=rot(X,lean),headR=rot(X,lean*.5),ankle=A,footR=rot(Z,toe),knee=V((out,-1,1.2)))
SEATZ=lambda F: F.ankle.z+F.shin*.985-.085
def supine(F,z,inc=0,y=0,x=.21,hips=0,feet=True,arch=0):
    """lying on a pad whose top is at height z under the hips; inc = angle of the back pad (0 flat, 30 incline, -20 decline)"""
    measure(F); R=rot(X,-(90-inc)); n=R@-Y; dep=max(F.but-F.hip.y,F.back-F.hip.y)
    base=V((0,y,z)); H=base+n*dep if inc<=0 else base+V((0,-.02,F.but-F.hip.y+.0)) 
    if inc>0: H=base+V((0,-dep*math.sin(math.radians(inc))*.9-.0,.095))
    p=dict(pelvis=H,pelvisR=rot(X,-(90-inc)*(1 if inc<=0 else .92)),chestR=rot(X,-(90-inc)+arch),headR=rot(X,-(90-inc)+8),ankle=V((x,H.y-F.thigh*.97,F.ankle.z)),footR=rot(Z,10),knee=V((.12,-1,1.3)),toeR=rot(Z,10))
    F.pad=(base,R,n,dep); return p
def mirror(v): return V((-v.x,v.y,v.z))
# ---- gear holders
class DB:
    """two dumbbells in the hands"""
    def setup(s,F): s.g=[gear.dumbbell(),gear.dumbbell()]; s.scene(F)
    def scene(s,F): pass
    def done(s,F,p):
        D=F.solve(p); s.ax=D['wrist.L'].to_3x3()@F.hl; s.p=F.gripp-s.ax*.014; s.chk(F,p); return D
    def chk(s,F,p): s.check=dict(elbow_deg=ang(F.shp,F.elp,F.wrp),knee=ang(F.hipp,F.kneep,p['ankle']))
    def gearpose(s,F,t): gear.along(s.g[0],s.p,s.ax); gear.along(s.g[1],mirror(s.p),mirror(s.ax)); s.move(F,t)
    def move(s,F,t): pass
class BB:
    """a barbell across both hands"""
    plate=.225; long=True; ez=False
    def setup(s,F): s.bar=gear.ezbar() if s.ez else gear.barbell(s.plate) if s.long else gear.shortbar(s.plate); s.scene(F)
    def scene(s,F): pass
    def done(s,F,p):
        D=F.solve(p); g=F.gripp; s.barp=V((0,g.y,g.z)); s.barn=D['wrist.L'].to_3x3()@F.hn; s.chk(F,p); return D
    def chk(s,F,p): s.check=dict(elbow_deg=ang(F.shp,F.elp,F.wrp),knee=ang(F.hipp,F.kneep,p['ankle']))
    def gearpose(s,F,t):
        if s.ez: n=V((0,s.barn.y,s.barn.z)).normalized(); y=n.cross(X); s.bar.matrix_world=Matrix.Translation(s.barp)@Matrix((X,y,n)).transposed().to_4x4()
        else: s.bar.location=s.barp
        s.move(F,t)
    def move(s,F,t): pass
class Bare:
    def setup(s,F): s.scene(F)
    def scene(s,F): pass
    def done(s,F,p): D=F.solve(p); s.check=dict(elbow_deg=ang(F.shp,F.elp,F.wrp),knee=ang(F.hipp,F.kneep,p['ankle'])); return D
    def gearpose(s,F,t): s.move(F,t)
    def move(s,F,t): pass
REST=dict(curl=(28,34,22),thumb=((.75,-.45,.35),(.85,-.3,.3),(.95,-.1,.2)))   # open, relaxed hand
def idle(F,p,out=.16,fwd=.04): fk(F,p,V((out,-fwd,-1)),V((out*.4,-fwd-.12,-1)),Y); p.update(REST); return p
