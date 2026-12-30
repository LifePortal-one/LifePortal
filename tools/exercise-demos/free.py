"""Free-weight exercises: dumbbells, barbells, benches. Keys are the catalogue's seed ids."""
from kit import *
from exercises import Squat
CAM=lambda az=38,el=6,z=.90,d=4.1,y=-.04,x=0: dict(az=az,el=el,target=(x,y,z),dist=d)
def benchz(F): return SEATZ(F)-.02
# ------------------------------------------------ standing and seated arms
class Arms(DB):
    seated=False; cam=CAM(); lift='first'; lean=0; back=True; bz=None
    def scene(s,F):
        measure(F)
        if s.seated:
            z=s.sz=SEATZ(F); gear.stool(z,0,(F.back-F.hip.y+.012,-3,.62) if s.back else None)
    def body(s,F,t=0): return seat(F,s.sz,0,-3 if s.back else 0) if s.seated else stand(F,lean=s.lean)
class HammerCurl(Arms):
    prim=['biceps','forearms']; sec=[]
    def pose(s,F,t):
        p=s.body(F); a=lerp(10,134,t); f=sag(a,.05); fk(F,p,V((.10,.0,-1)),f,rot(X,-a)@Y); return s.done(F,p)
class SeatedCurl(Arms):
    seated=True; prim=['biceps']; sec=['forearms']; cam=CAM(42,7,.72,3.9)
    def pose(s,F,t): p=s.body(F); fk(F,p,V((.13,.0,-1)),sag(lerp(10,136,t),.07),-X); return s.done(F,p)
class ReverseCurl(Arms):
    prim=['forearms']; sec=['biceps']
    def pose(s,F,t): p=s.body(F); fk(F,p,V((.10,.0,-1)),sag(lerp(12,128,t),.03),X); return s.done(F,p)
class LateralRaise(Arms):
    prim=['side_delts']; sec=['neck_traps']; cam=CAM(24,6,.92,4.4)
    def pose(s,F,t):
        p=s.body(F); p['clav']=(lerp(0,5,t),-4); a=math.radians(lerp(9,86,t)); c=.22
        u=V((math.sin(a)*math.cos(c),-math.sin(a)*math.sin(c),-math.cos(a))); b=a-math.radians(lerp(2,-3,t)); f=V((math.sin(b)*math.cos(c+.18),-math.sin(b)*math.sin(c+.18)-.05,-math.cos(b)))
        fk(F,p,u,f,Y); return s.done(F,p)
class SeatedLateral(LateralRaise): seated=True; back=False; cam=CAM(26,7,.72,4.2)
class FrontRaise(Arms):
    prim=['front_delts']; sec=['side_delts','chest']; cam=CAM(48,6,.92,4.3)
    def pose(s,F,t): p=s.body(F); a=lerp(9,90,t); fk(F,p,sag(a-2,.10),sag(a+4,.0),X); return s.done(F,p)
def over(F,p,u,f): return fk(F,p,u,f,X,-8)
class DBPress(Arms):
    """overhead press: elbows a little in front of the body, forearms upright"""
    prim=['front_delts','side_delts']; sec=['triceps']; cam=CAM(30,6,1.02,4.8); turn=0; ua=nrm(.72,-.42,-.55)
    def pose(s,F,t):
        p=s.body(F); p['clav']=(lerp(0,12,t),0); u=vslerp(s.ua,nrm(.24,-.05,1),t); f=vslerp(nrm(.06,.0,1),nrm(-.10,0,1),t)
        l=X if not s.turn else rot(Z,lerp(-s.turn,0,t))@X
        fk(F,p,u,f,l,-6); return s.done(F,p)
class SeatedDBPress(DBPress): seated=True; cam=CAM(32,7,.86,4.5)
class Arnold(SeatedDBPress):
    ua=nrm(.30,-.85,-.55); prim=['front_delts','side_delts']
    def pose(s,F,t):
        p=s.body(F); p['clav']=(lerp(0,12,t),0); m=nrm(.80,-.25,.10); u=vslerp(s.ua,m,t*2) if t<.5 else vslerp(m,nrm(.24,-.05,1),t*2-1)
        f=vslerp(nrm(.02,.05,1),nrm(-.10,0,1),t); fk(F,p,u,f,rot(Z,lerp(-178,0,clamp(t*1.5)))@X,-4); return s.done(F,p)
class PalmsInPress(DBPress):
    ua=nrm(.35,-.75,-.60)
    def pose(s,F,t): p=s.body(F); p['clav']=(lerp(0,12,t),0); fk(F,p,vslerp(s.ua,nrm(.12,-.06,1),t),vslerp(nrm(.04,.02,1),nrm(-.04,0,1),t),-Y); return s.done(F,p)
class DBShrug(Arms):
    prim=['neck_traps']; sec=['forearms']; cam=CAM(148,10,1.0,4.2)
    def pose(s,F,t): p=s.body(F); p['clav']=(lerp(-2,8.5,t),0); fk(F,p,V((.13,-.03,-1)),V((.05,-.09,-1)),Y); return s.done(F,p)
class DBUpright(Arms):
    prim=['side_delts','neck_traps']; sec=['biceps']; cam=CAM(32,6,.98,4.3)
    def pose(s,F,t):
        p=s.body(F); p['clav']=(lerp(0,7,t),0); u=vslerp(nrm(.10,-.12,-1),nrm(1,-.22,.05),t); f=vslerp(nrm(-.14,-.22,-1),nrm(-.72,-.34,-.42),t)
        fk(F,p,u,f,X); p['hd']=vslerp(f,nrm(-.12,-.25,-1),.7); return s.done(F,p)
class RearDelt(Arms):
    prim=['rear_delts']; sec=['mid_back']; cam=CAM(48,26,.80,4.4,-.12); 
    def body(s,F,t=0): return bent(F,155,68,lambda F,p:shoulder(F,p).y+.10,x=.12,head=.8)
    def pose(s,F,t):
        p=s.body(F); a=math.radians(lerp(8,84,t)); u=V((math.sin(a),-.12,-math.cos(a))); b=a-math.radians(16); fk(F,p,u,V((math.sin(b),-.20,-math.cos(b))),Y); return s.done(F,p)
class Kickback(RearDelt):
    prim=['triceps']; sec=['rear_delts']; cam=CAM(68,8,.80,4.2,-.05)
    def pose(s,F,t):
        p=s.body(F); u=p['chestR']@V((.16,.10,-1)); a=lerp(4,76,t); f=V((.02,math.sin(math.radians(a)),-math.cos(math.radians(a)))); fk(F,p,u,f,rot(X,a)@Y); return s.done(F,p)
class BBCurl(BB):
    long=False; plate=.13; prim=['biceps']; sec=['forearms']; cam=CAM(36,6,.90,4.2); lift='first'; gx=.0; l=-X; lo,hi=25,134
    def scene(s,F): measure(F)
    def pose(s,F,t):
        p=stand(F); S=shoulder(F,p); e=S+V((.10,-.02,-1)).normalized()*F.ua; a=math.radians(lerp(s.lo,s.hi,t)); R=F.fa*.985+F.handlen*.84
        g=V((F.sh.x+.05+s.gx,e.y-math.sin(a)*R,e.z-math.cos(a)*R)); bar(F,p,g,s.l,e-S,0,sag(lerp(s.lo,s.hi,t))); return s.done(F,p)
class CloseCurl(BBCurl): gx=-.11
class BBReverseCurl(BBCurl): l=X; prim=['forearms']; sec=['biceps']; hi=124
class EZCurl(BBCurl):
    ez=True
    def pose(s,F,t):
        p=stand(F); S=shoulder(F,p); e=S+V((.10,-.02,-1)).normalized()*F.ua; a=lerp(s.lo,s.hi,t); r=math.radians(a); R=F.fa*.985+F.handlen*.84
        d=sag(a); n=rot(X,-90)@d; l=(-X*1-n*gear.EZS*0).normalized(); g=V((.135,e.y-math.sin(r)*R,e.z-math.cos(r)*R)); bar(F,p,g,l,e-S,0,d); D=F.solve(p); pn=D['wrist.L'].to_3x3()@F.hn; p['hl']=(-X-pn*gear.EZS).normalized(); return s.done(F,p)
class MilitaryPress(BB):
    plate=.18; prim=['front_delts','side_delts']; sec=['triceps']; cam=CAM(30,6,1.10,5.25); lift='first'; seated=False
    def scene(s,F):
        measure(F)
        if s.seated: s.sz=SEATZ(F); gear.stool(s.sz,0,(F.back-F.hip.y+.012,-3,.62))
    def pose(s,F,t):
        p=seat(F,s.sz,0,-4) if s.seated else stand(F,lean=lerp(-6,0,t)); p['clav']=(lerp(0,12,t),0); S=shoulder(F,p); gx=F.sh.x+.085; L=reach(F)*.985
        z0=S.z+.045; z1=S.z+math.sqrt(L*L-(gx-S.x)**2); z=lerp(z0,z1,t); y0=F.chest@V((0,F.front,F.sh.z-.02)); yf=min(y0.y-.03,S.y-.155); y=lerp(yf,S.y-.01,clamp((t-.55)/.45)**1.5)
        bar(F,p,(gx,y,z),X,V((.55,-.75,-1)),-8); return s.done(F,p)
class SeatedMilitary(MilitaryPress): seated=True; cam=CAM(32,7,.90,4.8)
class BBShrug(BB):
    prim=['neck_traps']; sec=['forearms']; cam=CAM(148,10,.95,4.8); lift='first'
    def pose(s,F,t):
        p=stand(F); p['clav']=(lerp(-2,8.5,t),0); S=shoulder(F,p); measure(F); g=V((F.sh.x+.06,S.y-.155,S.z-math.sqrt(reach(F)**2-.155**2-.06**2)*.992)); bar(F,p,g,X,V((.6,.6,-.3)),0,-Z); return s.done(F,p)
class UprightRow(BB):
    long=False; prim=['side_delts','neck_traps']; sec=['biceps']; cam=CAM(32,6,.98,4.4); lift='first'
    def pose(s,F,t):
        measure(F); p=stand(F); p['clav']=(lerp(0,7,t),0); S=shoulder(F,p); gx=.135; z0=S.z-math.sqrt(reach(F)**2-.155**2-(S.x-gx)**2)*.992; z=lerp(z0,S.z-.10,t); y=S.y-lerp(.155,.20,t)
        p.update(grip=V((gx,y,z)),hl=X,elbow=V((1,-.05,.45)),r=.014,curl=FLAT,hd=vslerp(nrm(0,-.12,-1),nrm(0,-.45,-.9),t)); return s.done(F,p)
class OverheadExt(BB):
    ez=True; prim=['triceps']; sec=[]; cam=CAM(58,6,1.10,4.6); lift='first'
    def pose(s,F,t):
        p=stand(F,lean=-2); p['clav']=(11,0); S=shoulder(F,p); u=nrm(.16,-.16,1); e=S+u*F.ua; b=math.radians(lerp(118,14,t)); R=F.fa*.985+F.handlen*.84
        g=V((.135,e.y+math.sin(b)*R,e.z+math.cos(b)*R)); bar(F,p,g,X,u,-4,V((0,math.sin(b),math.cos(b)))); s.check={}; return s.done(F,p)
# ------------------------------------------------ bench
class Press(BB):
    """barbell bench press: bar from over the shoulders to the chest"""
    inc=0; gx=.13; prim=['chest']; sec=['triceps','front_delts']; cam=CAM(56,30,.62,4.9,.10); lift='up'; low=-.13; flare=(1,-.55,-1.2)
    rack=False
    def scene(s,F): p=supine(F,s.bz(F),s.inc,s.y0); b,R,n,d=F.pad; gear.bench(b,R,n); s.smith(F)
    y0=-.22
    def smith(s,F): pass
    def bz(s,F): return benchz(F)-(.0 if s.inc>=0 else -.05)
    def body(s,F): p=supine(F,s.bz(F),s.inc,s.y0,arch=4 if s.inc==0 else 0); p['clav']=(-3,-2); return p
    def pose(s,F,t):
        p=s.body(F); S=shoulder(F,p); gx=F.sh.x+s.gx; L=reach(F)*.985; top=V((gx,S.y-.03,S.z+math.sqrt(L*L-s.gx**2-.03**2))); c=F.chest@V((0,F.front-.018,F.sh.z+s.low)); g=top.lerp(V((gx,c.y,c.z)),t); g.y=lerp(top.y,c.y,t**.8)
        bar(F,p,g,X,V(s.flare),-6); return s.done(F,p)
class ClosePress(Press): gx=.0; prim=['triceps']; sec=['chest','front_delts']; flare=(.5,-1,-.9); low=-.22
class WidePress(Press): gx=.21
class InclinePress(Press): inc=32; cam=CAM(50,20,.72,4.9,.05); low=-.07; prim=['chest','front_delts']; sec=['triceps']
class DBBench(DB):
    inc=0; prim=['chest']; sec=['triceps','front_delts']; cam=CAM(54,30,.60,4.5,.10); lift='up'; y0=-.22; ft=-.42; neutral=False
    def bz(s,F): return benchz(F)-(.0 if s.inc>=0 else -.05)
    def scene(s,F): supine(F,s.bz(F),s.inc,s.y0); b,R,n,d=F.pad; gear.bench(b,R,n)
    def body(s,F): p=supine(F,s.bz(F),s.inc,s.y0); p['clav']=(-3,-2); return p
    def pose(s,F,t):
        p=s.body(F); u=vslerp(nrm(.14,-.06,1),nrm(.86,s.ft,-.24),t); f=vslerp(nrm(-.12,0,1),nrm(.05,-.02,1),t); fk(F,p,u,f,-Y if s.neutral else X,0 if s.neutral else -6); return s.done(F,p)
class DBIncline(DBBench): inc=32; cam=CAM(48,20,.72,4.5,.05); prim=['chest','front_delts']; sec=['triceps']
class DBNeutral(DBBench): neutral=True; ft=-.95
class DBFloor(DBBench):
    cam=CAM(50,20,.30,4.7,.0); floor=-.012
    def bz(s,F): return .012
    def scene(s,F): gear.mat_floor()
    def body(s,F):
        p=supine(F,.0,0,.05); p['ankle']=V((.16,p['pelvis'].y-F.thigh*.80,F.ankle.z)); p['knee']=V((.05,-.3,1)); return p
    def pose(s,F,t):
        p=s.body(F); S=shoulder(F,p); dz=min(.24,(S.z-.05)/F.ua); u=vslerp(nrm(.14,-.06,1),V((.80,-.55,-dz)).normalized(),t); fk(F,p,u,vslerp(nrm(-.12,0,1),nrm(.03,-.02,1),t),X,-6); return s.done(F,p)
class Fly(DBBench):
    sec=['front_delts']; el=24
    def pose(s,F,t):
        p=s.body(F); a=math.radians(lerp(76,-8,t)); b=a+math.radians(s.el); u=V((math.cos(a),-.16,math.sin(a))); f=V((math.cos(b),-.12,math.sin(b))); fk(F,p,u,f,-Y); return s.done(F,p)
class InclineFly(Fly): inc=32; cam=DBIncline.cam; prim=['chest','front_delts']; sec=[]
class Skull(Press):
    ez=True; prim=['triceps']; sec=[]; lift='up'; cam=CAM(62,14,.66,4.6,.10)
    def pose(s,F,t):
        p=s.body(F); S=shoulder(F,p); u=nrm(.10,lerp(.10,.30,t),1); e=S+u*F.ua; b=math.radians(lerp(-2,102,t)); R=F.fa*.985+F.handlen*.84; g=V((.135,e.y+math.sin(b)*R,e.z+math.cos(b)*R))
        bar(F,p,g,X,u,-4,V((0,math.sin(b),math.cos(b)))); return s.done(F,p)
class DBSkull(DBBench):
    prim=['triceps']; sec=[]; cam=Skull.cam
    def pose(s,F,t):
        p=s.body(F); a=lerp(-2,104,t); r=math.radians(a); fk(F,p,V((.06,lerp(.08,.26,t),1)),V((-.03,math.sin(r),math.cos(r))),rot(X,-a)@-Y); return s.done(F,p)
class InclineCurl(DBBench):
    inc=52; prim=['biceps']; sec=['forearms']; cam=CAM(52,8,.72,4.3,.02); lift='first'; ham=False
    def pose(s,F,t):
        p=s.body(F); p['headR']=rot(X,-26); a=lerp(6,134,t); fk(F,p,V((.17,.02,-1)),sag(a,.10),rot(X,-a)@Y if s.ham else -X); return s.done(F,p)
class InclineHammer(InclineCurl): ham=True; prim=['biceps','forearms']; sec=[]
# ------------------------------------------------ squat family
class SquatBase:
    top=176; K=62; leanmax=30; x=.17; toe=18; lift='up'; tilt=.9; prim=['quads','glutes']; sec=['hamstrings']; cam=CAM(35,8,.84,4.5,0)
    def load(s,F,p): return shoulder(F,p).y-.03
    def legs(s,F,t): return bent(F,lerp(s.top,s.K,t),lerp(1,s.leanmax,t),s.load,x=s.x,toe=s.toe,tilt=s.tilt,knee_out=4)
class AirSquat(SquatBase,Bare):
    leanmax=36
    def load(s,F,p): return shoulder(F,p).y*.6+p['pelvis'].y*.4-.05
    def pose(s,F,t): p=s.legs(F,t); a=lerp(14,88,clamp(t*1.4)); fk(F,p,sag(a,.10),sag(a+5,-.02),Y); p['hl']=(rot(X,-a)@Y); p.update(REST); return s.done(F,p)
class DBSquat(SquatBase,DB):
    x=.15; leanmax=33
    def load(s,F,p): return shoulder(F,p).y-.0
    def pose(s,F,t): p=s.legs(F,t); fk(F,p,V((.20,.0,-1)),V((.06,-.02,-1)),Y); return s.done(F,p)
class Goblet(SquatBase,Bare):
    leanmax=20; x=.19; toe=24
    def scene(s,F): s.db=gear.dumbbell(); measure(F)
    def load(s,F,p): return shoulder(F,p).y-.09
    def pose(s,F,t):
        p=s.legs(F,t); C=F.chest; R=p['chestR']; g=(shoulder(F,p),F.chest@V((.036,F.front-.075,F.sh.z-.10)))[1]; s.c=F.chest@V((0,F.front-.075,F.sh.z-.145))
        p.update(wrist=g+R@V((.018,.035,-.055)),hd=R@V((-.30,-.35,.9)),hl=R@V((.35,-1,-.25)),elbow=V((.45,-.5,-1)),curl=(24,34,24),r=.014); ease(F,p); s.R=R; return s.done(F,p)
    def move(s,F,t): s.db.matrix_world=Matrix.Translation(s.c)@(s.R@rot(Y,90)).to_4x4()
class FrontSquat(SquatBase,BB):
    leanmax=17; x=.17; K=60
    def scene(s,F): measure(F)
    def load(s,F,p): return shoulder(F,p).y-.075
    def pose(s,F,t):
        p=s.legs(F,t); p['clav']=(5,6); R=p['chestR']; shoulder(F,p)
        p.update(wrist=F.chest@V((F.sh.x+.055,F.sh.y-.150,F.sh.z+.012)),hd=R@V((-.05,.80,.60)),hl=X,elbow=R@V((.30,-1,-.45)),curl=(30,58,40)); ease(F,p); D=s.done(F,p); s.barp=F.chest@V((0,F.sh.y-.080,F.sh.z+.050)); return D
class SmithSquat(Squat):
    def setup(s,F):
        s.bar=gear.barbell(.20); s.rails=[gear.cyl((k*.60,0,.03),(k*.60,0,2.15),.016,gear.STEEL()) for k in(1,-1)]; fr=gear.FRAME(); s.fix=False
        s.parts=[gear.box((k*.60,.0,.03),(.08,.9,.06),fr) for k in(1,-1)]+[gear.box((0,0,2.15),(1.30,.07,.07),fr)]
    def gearpose(s,F,t):
        s.bar.location=s.barp
        if not s.fix:
            s.fix=True
            for o in s.rails+s.parts: o.location.y+=s.barp.y
    cam=dict(az=33,el=8,target=(0,.0,1.0),dist=5.3)
class GoodMorning(SquatBase,BB):
    plate=.18; prim=['hamstrings','lower_back']; sec=['glutes']; cam=CAM(116,10,.90,4.8,-.05); top=174; K=158; leanmax=70; x=.14; toe=10
    def load(s,F,p): shoulder(F,p); return (F.chest@V((0,F.h('neck01').y+.088,F.sh.z+.052))).y*.55+p['pelvis'].y*.45-.02
    def pose(s,F,t):
        p=s.legs(F,t); p['clav']=(6,-10); R=p['chestR']; F.solve(dict(p,wrist=V((.3,0,.8)),hd=-Z,hl=X,elbow=Y)); b=F.chest@V((0,F.h('neck01').y+.088,F.sh.z+.052)); fwd=(R@V((0,-.1,1))).normalized()
        p.update(grip=V((F.sh.x+.21,b.y,b.z)),hd=fwd,hl=X,elbow=R@V((.15,.45,-1)),r=.014,curl=FLAT)
        F.solve(p)
        for _ in range(4): p['hd']=(fwd*.35+(F.wrp-F.elp).normalized()*.65).normalized(); F.solve(p)
        return s.done(F,p)
class Pull(BB):
    """deadlift family: the bar travels close to the legs over the middle of the foot"""
    prim=['glutes','hamstrings','lower_back']; sec=['quads','neck_traps','forearms']; cam=CAM(48,9,.78,4.8,-.04); x=.13; toe=10; gx=.27; K0=102; K1=177; z0=None; start='floor'; lift='first'; out=0; rad=(.085,.062)
    def clear(s,F,p,z):
        """how far back the bar can be at height z without touching shin or thigh"""
        H=V((F.hip.x,0,0)); A=p['ankle']; F.solve(dict(p,wrist=V((.3,0,.8)),hd=-Z,hl=X,elbow=Y)); k,h=F.kneep,F.hipp; ys=[]
        for zz in(z-.03,z,z+.03):
            if zz<k.z: q=(zz-A.z)/max(.05,k.z-A.z); ys.append(lerp(A.y,k.y,clamp(q))-s.rad[1])
            else: q=(zz-k.z)/max(.05,h.z-k.z); ys.append(lerp(k.y,h.y,clamp(q))-lerp(.066,s.rad[0]+.035,clamp(q)))
        return min(ys)
    def pose(s,F,t):
        measure(F); K=lerp(s.K0,s.K1,t); st=stand(F,x=s.x,toe=s.toe); S=shoulder(F,st); ztop=S.z-math.sqrt(reach(F)**2-(s.gx-F.sh.x)**2-.11**2)*.993; z0=s.z0 if s.z0 else .225; z=lerp(z0,ztop,t); L=reach(F)*.993
        off=lerp(.035,.105,t**1.5); s.by=F.ankle.y-.055
        def load(F,p): return shoulder(F,p).y-off
        def want(F,p):
            S=shoulder(F,p); y=min(F.ankle.y-.055,s.clear(F,p,z) if s.x<.2 else 9); return S.z-math.sqrt(max(.01,L*L-(s.gx-S.x)**2-(S.y-y)**2))-z
        p=bent(F,K,0,load,x=s.x,toe=s.toe,tilt=.92,head=lerp(.55,.6,t),knee_out=s.out,wantz=want); y=min(F.ankle.y-.055,s.clear(F,p,z) if s.x<.2 else 9)
        p.update(grip=V((s.gx,y,z)),hl=X,elbow=V((.5,.8,0)),r=.014,curl=FLAT,hd=-Z); S=shoulder(F,p); p['hd']=(V((s.gx,y,z))-S).normalized(); return s.done(F,p)
    def chk(s,F,p): s.check=dict(lean=F.lean,knee=ang(F.hipp,F.kneep,p['ankle']),bar_y_from_mid_cm=100*(s.barp.y-(F.ankle.y-.055)),z=100*s.barp.z,elbow_deg=ang(F.shp,F.elp,F.wrp))
class RDL(Pull):
    prim=['hamstrings','glutes']; sec=['lower_back','forearms']; K0=176; K1=155; lift='up'; cam=CAM(116,9,.85,4.8,-.02)
    def pose(s,F,t):
        S=shoulder(F,stand(F,x=s.x,toe=s.toe)); s.t=t
        return Pull.pose(s,F,1-t)
    K0,K1=155,177
    z0=.36
class StiffDL(RDL): K0,K1=166,177; z0=.32
class Sumo(Pull): x=.40; toe=38; gx=.155; K0=100; out=2; cam=CAM(24,9,.78,4.9,-.04); prim=['glutes','quads']; sec=['hamstrings','lower_back','adductors']
class DBRDL(RDL):
    def setup(s,F): s.g=[gear.dumbbell(),gear.dumbbell()]; s.gx=.165
    def done(s,F,p):
        D=F.solve(p); s.ax=D['wrist.L'].to_3x3()@F.hl; s.p=F.gripp-s.ax*.014; s.barp=F.gripp; s.chk(F,p); return D
    gearpose=DB.gearpose; move=DB.move
class BentRow(BB):
    plate=.225; prim=['lats','mid_back']; sec=['biceps','rear_delts']; cam=CAM(112,16,.80,4.7,-.12); lift='first'; l=X; lean=58; gx=.09; K=152; hit=-.30
    def scene(s,F): measure(F)
    def body(s,F): return bent(F,s.K,s.lean,lambda F,p:shoulder(F,p).y+.15,x=.13,head=.62)
    def pose(s,F,t):
        p=s.body(F); p['clav']=(0,lerp(8,-9,t)); S=shoulder(F,p); gx=F.sh.x+s.gx; low=V((gx,S.y-.0,S.z-math.sqrt(reach(F)**2-s.gx**2)*.985)); c=F.chest@V((0,F.belly-.022,F.sh.z+s.hit)); g=low.lerp(V((gx,c.y,c.z)),t)
        bar(F,p,g,s.l,V((.42,.55,1)) if s.l.x>0 else V((.16,.6,1)),0,-Z); return s.done(F,p)
class ReverseRow(BentRow): l=-X; gx=.04; hit=-.32; prim=['lats']; sec=['mid_back','biceps']
class DBRow(DB):
    prim=['lats','mid_back']; sec=['biceps','rear_delts']; cam=BentRow.cam; lift='first'
    def pose(s,F,t):
        p=BentRow.body(BentRow,F); p['clav']=(0,lerp(8,-9,t)); u=vslerp(nrm(.06,-.02,-1),p['chestR']@V((.30,.42,-.9)).normalized(),t); f=vslerp(nrm(.0,-.03,-1),nrm(.02,-.02,-1),t); fk(F,p,u,f,vslerp(X,Y,.85)); return s.done(F,p)
# ------------------------------------------------ lunges
class Lunge(DB):
    """split stance; t=0 up, 1 down. hold: how the arms carry the load"""
    prim=['quads','glutes']; sec=['hamstrings']; cam=CAM(62,8,.84,4.5,0); lift='up'; step=.80; high=0; hold='db'
    def scene(s,F):
        measure(F)
        if s.high: s.by=None
    def legs(s,F,t):
        fy=-.36*F.thigh/.419; A=V((.10,fy,F.ankle.z)); fp=lerp(42,56,t) if not s.high else 0
        by=fy+s.step*F.thigh/.419; B=V((.10,by,F.ball.z+s.high))
        if s.high: fR=rot(X,150); A2=V((.10,by-.02,s.high+.075)); tR=fR
        else: fR=rot(X,fp); A2=B+fR@(F.ankle-F.ball); tR=Matrix.Identity(3)
        lean=lerp(3,9 if not s.high else 16,t); 
        lo=F.ankle.z+F.shin*.985+.012 if not s.high else F.ankle.z+F.shin*.97+.02
        # height at the top: the longer of the two legs just short of straight
        y=lerp(lerp(fy,by,.46),fy+F.thigh*.90 if not s.high else fy+F.thigh*.86,t)
        def zmax(A,k): d=(F.thigh+F.shin)*k; return A.z+math.sqrt(max(.01,d*d-(y-A.y)**2))
        hi=min(zmax(A,.99),zmax(A2,.988)); z=lerp(hi,lo,t)
        p=dict(pelvis=V((0,y,z)),pelvisR=rot(X,lean*.6),chestR=rot(X,lean),headR=rot(X,lean*.4),ankle=A,footR=Matrix.Identity(3),knee=V((.03,-1,.15)))
        q=dict(p,ankle=A2,footR=fR,toeR=tR,knee=V((.0,-.55,-1)) if t>.5 else V((0,-1,-.6))); q['knee']=V((0,-1,-.6)); return p,q
    def pose(s,F,t):
        p,q=s.legs(F,t); 
        for r in(p,q): s.arms(F,r,t)
        D=F.solve2(p,q); s.ax=D['wrist.L'].to_3x3()@F.hl; s.p=F.gripp-s.ax*.014
        s.check=dict(front_knee=ang(F.hipp,F.kneep,p['ankle']),back_knee=ang(F.other['hipp'],F.other['kneep'],q['ankle']),back_knee_z_cm=100*F.other['kneep'].z,legres_mm=1000*max(F.legres,F.other['legres']),knee_ahead_of_toe_cm=100*(F.ankle.y-F.ball.y+.05-(p['ankle'].y-F.kneep.y)))
        s.extra(F,p); return D
    def extra(s,F,p): pass
    def arms(s,F,p,t): fk(F,p,V((.17,.02,-1)),V((.05,-.04,-1)),Y)
class BodyLunge(Lunge):
    def setup(s,F): s.scene(F)
    def arms(s,F,p,t):   # hands on the hips
        S=shoulder(F,p); w=p['pelvis']+V((F.hip.x+.075,-.03,.105)); p.update(wrist=w+V((.055,.035,.03)),hd=V((-.55,-.62,-.35)),hl=V((.1,-.45,-.9)),elbow=V((1,.55,0)),curl=(22,24,14),thumb=((.55,-.5,-.5),(.7,-.3,-.55),(.8,-.1,-.4)))
    def gearpose(s,F,t): pass
class BarLunge(Lunge,BB):
    plate=.18
    def setup(s,F): s.bar=gear.barbell(.18); measure(F)
    def arms(s,F,p,t):
        p['clav']=(6,-10); R=p['chestR']; F.solve(dict(p,wrist=V((.3,0,.8)),hd=-Z,hl=X,elbow=Y)); b=F.chest@V((0,F.h('neck01').y+.088,F.sh.z+.052)); s.barp=b; fwd=(R@V((0,-.1,1))).normalized()
        p.update(grip=V((F.sh.x+.21,b.y,b.z)),hd=fwd,hl=X,elbow=R@V((.15,.45,-1)),r=.014,curl=FLAT); F.solve(p)
        for _ in range(4): p['hd']=(fwd*.35+(F.wrp-F.elp).normalized()*.65).normalized(); F.solve(p)
    def gearpose(s,F,t): s.bar.location=s.barp
class Bulgarian(Lunge):
    high=.42; step=.92
    def scene(s,F):
        measure(F); by=(-.36+s.step)*F.thigh/.419; z=s.high; gear.box((0,by+.10,z-.035),(.95,.30,.07),gear.PAD(),None,.022)
        for x in(.34,-.34): gear.box((x,by+.10,(z-.07)/2),(.06,.06,z-.07),gear.FRAME()); gear.box((x,by+.10,.02),(.06,.36,.04),gear.FRAME())
class BulgarianBare(Bulgarian):
    setup=BodyLunge.setup; arms=BodyLunge.arms; gearpose=BodyLunge.gearpose
FREE={'fedb:Hammer_Curls':HammerCurl,'fedb:Seated_Dumbbell_Curl':SeatedCurl,'fedb:Standing_Dumbbell_Reverse_Curl':ReverseCurl,'fedb:Side_Lateral_Raise':LateralRaise,'fedb:Seated_Side_Lateral_Raise':SeatedLateral,'fedb:Front_Two-Dumbbell_Raise':FrontRaise,
'fedb:Standing_Dumbbell_Press':DBPress,'fedb:Seated_Dumbbell_Press':SeatedDBPress,'fedb:Arnold_Dumbbell_Press':Arnold,'fedb:Standing_Palms-In_Dumbbell_Press':PalmsInPress,'fedb:Dumbbell_Shrug':DBShrug,'fedb:Standing_Dumbbell_Upright_Row':DBUpright,'fedb:Reverse_Flyes':RearDelt,'fedb:Tricep_Dumbbell_Kickback':Kickback,
'fedb:Barbell_Curl':BBCurl,'fedb:Close-Grip_Standing_Barbell_Curl':CloseCurl,'fedb:Reverse_Barbell_Curl':BBReverseCurl,'fedb:EZ-Bar_Curl':EZCurl,'fedb:Standing_Military_Press':MilitaryPress,'fedb:Seated_Barbell_Military_Press':SeatedMilitary,'fedb:Barbell_Shrug':BBShrug,'fedb:Upright_Barbell_Row':UprightRow,'fedb:Standing_Overhead_Barbell_Triceps_Extension':OverheadExt,
'fedb:Barbell_Bench_Press_-_Medium_Grip':Press,'fedb:Close-Grip_Barbell_Bench_Press':ClosePress,'fedb:Wide-Grip_Barbell_Bench_Press':WidePress,'fedb:Barbell_Incline_Bench_Press_-_Medium_Grip':InclinePress,'fedb:Dumbbell_Bench_Press':DBBench,'fedb:Incline_Dumbbell_Press':DBIncline,'fedb:Dumbbell_Bench_Press_with_Neutral_Grip':DBNeutral,'fedb:Dumbbell_Floor_Press':DBFloor,'fedb:Dumbbell_Flyes':Fly,'fedb:Incline_Dumbbell_Flyes':InclineFly,'fedb:EZ-Bar_Skullcrusher':Skull,'fedb:Lying_Dumbbell_Tricep_Extension':DBSkull,'fedb:Incline_Dumbbell_Curl':InclineCurl,'fedb:Incline_Hammer_Curls':InclineHammer,
'fedb:Bodyweight_Squat':AirSquat,'fedb:Dumbbell_Squat':DBSquat,'fedb:Goblet_Squat':Goblet,'fedb:Front_Barbell_Squat':FrontSquat,'fedb:Smith_Machine_Squat':SmithSquat,'fedb:Good_Morning':GoodMorning,'fedb:Barbell_Deadlift':Pull,'fedb:Romanian_Deadlift':RDL,'fedb:Stiff-Legged_Barbell_Deadlift':StiffDL,'fedb:Sumo_Deadlift':Sumo,'lp:Dumbbell_Romanian_Deadlift':DBRDL,'fedb:Bent_Over_Barbell_Row':BentRow,'fedb:Reverse_Grip_Bent-Over_Rows':ReverseRow,'fedb:Bent_Over_Two-Dumbbell_Row':DBRow,
'fedb:Dumbbell_Lunges':Lunge,'fedb:Bodyweight_Walking_Lunge':BodyLunge,'fedb:Barbell_Lunge':BarLunge,'fedb:Split_Squat_with_Dumbbells':Bulgarian,'lp:Bulgarian_Split_Squat':BulgarianBare}
