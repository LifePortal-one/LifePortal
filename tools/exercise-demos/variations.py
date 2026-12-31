"""Variations of the common exercises: other grips, one arm at a time, alternating arms, other equipment.
Each class changes as little as possible of the movement it comes from."""
from kit import *
from free import *
from stations import *
from moves import Two,other,foot,size,keys,swingarm,fit,kettlebell
from timing import phase
def pulse(x): return phase(x,'first')[0] if 0<=x<=1 else 0.
PALM=dict(curl=(4,6,4),thumb=((.62,-.78,.05),(.72,-.68,.08),(.85,-.5,.05)))
def onhip(F,p):
    """the hand rests on the hip"""
    w=p['pelvis']+p['pelvisR']@V((F.hip.x+.075,-.03,.105)); p.pop('grip',None); p.update(wrist=w+V((.055,.035,.03)),hd=V((-.55,-.62,-.35)),hl=V((.1,-.45,-.9)),elbow=V((1,.55,0)),curl=(22,24,14),thumb=((.55,-.5,-.5),(.7,-.3,-.55),(.8,-.1,-.4))); return p
def plate(r=.18,w=.045):
    """a loose weight plate, lying in its own XZ plane"""
    e=gear.empty('Plate'); gear.cyl((0,-w/2,0),(0,w/2,0),r,RB(),e,.010,96); gear.cyl((0,-w/2-.003,0),(0,w/2+.003,0),r*.55,AC(),e); gear.cyl((0,-w/2-.005,0),(0,w/2+.005,0),r*.18,ST(),e); return e
# ================================================= one arm at a time
class Duo:
    """put before a two-dumbbell class: the arms take turns"""
    lift='cycle'; span=.58
    def halves(s,u): return pulse(u/s.span if u<s.span else -1),pulse(((u-.5)%1)/s.span)
    def glow(s,u): return .62+.38*max(s.halves(u))
    def done(s,F,p): return p
    def rest(s,F,p): return p
    def pose(s,F,u):
        a,b=s.halves(u); sup=super(); p=dict(sup.pose(F,a)); q=dict(sup.pose(F,b)); return s.two(F,p,q)
    def two(s,F,p,q):
        D=F.solve2(p,q); o=F.other; s.ax=D['wrist.L'].to_3x3()@F.hl; s.p=F.gripp-s.ax*.014; s.ax2=o['ax']; s.p2=o['gripp']-s.ax2*.014; s.check=dict(elbow_deg=ang(F.shp,F.elp,F.wrp),o_elbow=ang(o['shp'],o['elp'],o['wrp'])); return D
    def gearpose(s,F,t): gear.along(s.g[0],s.p,s.ax); gear.along(s.g[1],mirror(s.p2),mirror(s.ax2)); s.move(F,t)
class Solo(Duo):
    """put before a two-dumbbell class: the left arm works, the right hand rests on the hip"""
    lift='first'; only=1
    def setup(s,F): s.g=[gear.dumbbell()]; s.scene(F); F.only=s.only
    def rest(s,F,p): return onhip(F,p)
    def pose(s,F,t): p=dict(super(Duo,s).pose(F,t)); q=s.rest(F,dict(p,clav=(0,0))); return s.two(F,p,q)
    def gearpose(s,F,t): gear.along(s.g[0],s.p,s.ax); s.move(F,t)
class PlainCurl(Arms):
    prim=['biceps']; sec=['forearms']
    def pose(s,F,t): p=s.body(F); fk(F,p,V((.11,.0,-1)),sag(lerp(12,136,t),.06),-X); return s.done(F,p)
class AltCurl(Duo,PlainCurl): pass
class AltHammer(Duo,HammerCurl): pass
class AltIncline(Duo,InclineCurl): lift='cycle'
class AltPress(Duo,DBPress): pass
class AltFront(Duo,FrontRaise): pass
class OnePress(Solo,DBPress): pass
class OneLateral(Solo,LateralRaise): pass
class _CrossHammer(Arms):
    prim=['biceps','forearms']; sec=[]; cam=CAM(24,6,.92,4.2)
    def pose(s,F,t):
        p=s.body(F); a=lerp(10,122,t); x=lerp(.04,-.62,t); f=sag(a,x); l=(rot(X,-a)@Y); fk(F,p,V((.10,lerp(0,-.14,t),-1)),f,l); return s.done(F,p)
class CrossHammer(Duo,_CrossHammer): pass
class Zottman(Arms):
    """palms up on the way up, palms down on the way down"""
    prim=['biceps','forearms']; sec=[]; lift='cycle'
    def glow(s,u): return phase(u,'first')[1] if u<.48 else .85
    def pose(s,F,u):
        t=phase(u,'first')[0]; k=ease01((u-.40)/.14)*(1-ease01((u-.86)/.14)); p=s.body(F); a=lerp(12,132,t); f=sag(a,.06); fk(F,p,V((.11,0,-1)),f,turn(f,-X,180*k)); return s.done(F,p)
def ease01(x): x=clamp(x); return x*x*(3-2*x)
def turn(axis,v,deg): return Matrix.Rotation(math.radians(deg),3,axis)@v
class Concentration(Solo,Arms):
    """sitting, the elbow against the inside of the thigh"""
    prim=['biceps']; sec=['forearms']; cam=CAM(30,10,.62,4.0,-.18)
    def scene(s,F): measure(F); s.sz=.44; gear.box((0,.06,s.sz-.035),(.95,.32,.07),PD(),None,.022); [gear.box((k*.36,.06,(s.sz-.07)/2),(.06,.26,s.sz-.07),FR()) for k in(1,-1)]
    def pose(s,F,t):
        H=V((0,.04,s.sz+.095)); d=nrm(.42,-1,0); kn=H+V((F.hip.x,0,0))+d*F.thigh*.97; p=dict(pelvis=H,pelvisR=rot(X,30),chestR=rot(X,46),headR=rot(X,34),ankle=V((kn.x+.03,kn.y-.0,F.ankle.z)),footR=rot(Z,22),knee=V((.5,-1,1)),clav=(-6,10)); q=dict(p); S=shoulder(F,p); K=F.kneep; e=V((K.x-.085,K.y+.09,K.z-.01)); u=(e-S).normalized()
        a=lerp(14,128,t); f=V((lerp(-.02,-.30,t),-math.sin(math.radians(a)),-math.cos(math.radians(a)))); fk(F,p,u,f,-X); w=V((K.x-.02,K.y+.12,K.z+.085)); q.update(wrist=w,hd=nrm(.10,-.9,-.25),hl=nrm(1,.1,.2),elbow=V((1,.3,.2)),curl=(16,30,20),thumb=PALM['thumb'],clav=(0,8)); return s.two(F,p,q)
class PreacherDB(Preacher):
    """a dumbbell in each hand on the preacher pad"""
    ham=False
    def scene(s,F): Preacher.scene(s,F); [setattr(o,'hide_render',True) for o in s.bar.children]; s.db=[gear.dumbbell(),gear.dumbbell()]
    def pose(s,F,t):
        p=seat(F,s.sz,0,8); p['clav']=(2,10); S=shoulder(F,p); a=lerp(90-s.tilt+8,142,t); f=sag(a,.04); fk(F,p,V((-.02,s.u.y,s.u.z)),f,rot(X,-a)@Y if s.ham else -X); return s.done(F,p)
    def gearpose(s,F,t): q=s.g-s.ax*.014; gear.along(s.db[0],q,s.ax); gear.along(s.db[1],mirror(q),mirror(s.ax))
class PreacherHammer(PreacherDB): ham=True; prim=['biceps','forearms']; sec=[]
class PreacherReverse(Preacher):
    prim=['forearms']; sec=['biceps']
    def scene(s,F): Preacher.scene(s,F); [setattr(o,'hide_render',True) for o in s.bar.children]; s.b2=gear.shortbar(.10)
    def pose(s,F,t):
        p=seat(F,s.sz,0,8); p['clav']=(2,10); S=shoulder(F,p); e=S+V((-.02,s.u.y,s.u.z)).normalized()*F.ua; a=lerp(90-s.tilt+8,132,t); r=math.radians(a); R=F.fa*.985+F.handlen*.84; bar(F,p,(.17,e.y-math.sin(r)*R,e.z-math.cos(r)*R),X,e-S,0,sag(a)); return s.done(F,p)
    def gearpose(s,F,t): s.b2.location=(0,s.g.y,s.g.z)
class PreacherMachine(Preacher):
    """preacher pad with a lever arm instead of a free bar"""
    def scene(s,F):
        Preacher.scene(s,F); [setattr(o,'hide_render',True) for o in s.bar.children]; s.han=grips(); s.lv=[gear.rod(.018,FR()) for _ in(0,1)]; s.x=gear.rod(.016,FR()); p=seat(F,s.sz,0,8); p['clav']=(2,10); S=shoulder(F,p); s.e=S+V((-.04,s.u.y,s.u.z)).normalized()*F.ua; [gear.cyl((k*.30,s.e.y,s.e.z),(k*.42,s.e.y,s.e.z),.026,ST()) for k in(1,-1)]; [gear.box((k*.40,s.e.y,s.e.z/2),(.06,.08,s.e.z),FR()) for k in(1,-1)]
    def pose(s,F,t):
        p=seat(F,s.sz,0,8); p['clav']=(2,10); S=shoulder(F,p); e=s.e; a=lerp(90-s.tilt+8,140,t); r=math.radians(a); R=F.fa*.985+F.handlen*.84; bar(F,p,(.15,e.y-math.sin(r)*R,e.z-math.cos(r)*R),-X,e-S,0,sag(a)); return s.done(F,p)
    def gearpose(s,F,t):
        c=V((0,s.g.y,s.g.z)); s.both(s.han,c+X*.08,c+X*.22); gear.stretch(s.x,c-X*.33,c+X*.33); s.both(s.lv,V((.33,s.e.y,s.e.z)),c+X*.33)
class WideCurl(BBCurl): gx=.10
class CloseEZ(EZCurl): pass
class DragCurl(BBCurl):
    """the bar slides up along the body, the elbows go back"""
    cam=CAM(62,6,.95,4.2)
    def pose(s,F,t):
        p=stand(F); S=shoulder(F,p); y=min(F.front,F.belly)-.035; zl=S.z-math.sqrt(reach(F)**2-(y-S.y)**2)*.985; g=V((F.sh.x+.045,y,lerp(zl,F.sh.z-.18,t))); bar(F,p,g,-X,V((.16,1,-.25)),0,nrm(0,-.4,-1)); return s.done(F,p)
class SpiderCurl(DBBench):
    """chest on a steep bench, arms hanging straight down"""
    prim=['biceps']; sec=['forearms']; lift='first'; cam=CAM(74,8,.80,4.4,-.12); tilt=42; dumb=True
    def setup(s,F):
        measure(F); s.g=[gear.dumbbell(),gear.dumbbell()]; s.scene(F)
    def scene(s,F):
        R=rot(X,s.tilt); s.R=R; n=R@-Y; s.H=V((0,.30,F.ankle.z+(F.thigh+F.shin)*.93)); u=R@Z; c=s.H+u*.33+n*(-F.front+F.hip.y+.040); gear.box(c,(.27,.07,.62),PD(),None,.026,R); fr=FR(); gear.stretch(gear.rod(.028,fr),c+n*.04,(0,c.y-.05,.06)); gear.box((0,c.y+.05,.03),(.08,.95,.06),fr); [gear.box((0,c.y+k,.03),(.60,.08,.06),fr) for k in(-.40,.50)]
    def body(s,F):
        A=V((.13,s.H.y+.20,F.ball.z)); fR=rot(X,24); a=A+fR@(F.ankle-F.ball); return dict(pelvis=s.H,pelvisR=rot(X,s.tilt*.92),chestR=s.R,headR=rot(X,s.tilt*.55),ankle=a,footR=fR,toeR=Matrix.Identity(3),knee=V((.03,-1,-.1)),clav=(0,8))
    def pose(s,F,t):
        p=s.body(F); fk(F,p,V((.05,-.04,-1)),sag(lerp(6,128,t),.0),-X); return s.done(F,p)
class InclineRow(SpiderCurl):
    prim=['mid_back','lats']; sec=['biceps','rear_delts']; cam=CAM(120,14,.86,4.6,-.05)
    def pose(s,F,t):
        p=s.body(F); p['clav']=(0,lerp(9,-10,t)); u=vslerp(nrm(.05,-.03,-1),p['chestR']@nrm(.38,.55,-.75),t); fk(F,p,u,vslerp(nrm(0,-.03,-1),nrm(.0,-.05,-1),t),vslerp(X,Y,.8)); return s.done(F,p)
class InclineRearDelt(SpiderCurl):
    prim=['rear_delts']; sec=['mid_back']; cam=CAM(140,20,.90,4.8,-.05); tilt=62
    def pose(s,F,t):
        p=s.body(F); a=math.radians(lerp(6,82,t)); b=a-math.radians(12); fk(F,p,V((math.sin(a),-.12,-math.cos(a))),V((math.sin(b),-.18,-math.cos(b))),Y); return s.done(F,p)
class RowNeutral(DBRow):
    def pose(s,F,t):
        p=BentRow.body(BentRow,F); p['clav']=(0,lerp(8,-9,t)); u=vslerp(nrm(.05,-.02,-1),p['chestR']@V((.16,.46,-.9)).normalized(),t); fk(F,p,u,vslerp(nrm(.0,-.03,-1),nrm(.0,-.02,-1),t),Y); return s.done(F,p)
class RearDeltRow(BentRow): gx=.24; hit=-.10; prim=['rear_delts','mid_back']; sec=['lats','biceps']; plate=.18; lean=66
class SeatedRear(Arms):
    """sitting on the end of a bench, chest over the thighs"""
    prim=['rear_delts']; sec=['mid_back']; cam=CAM(48,20,.62,4.3,-.16)
    def scene(s,F): measure(F); s.sz=.44; gear.box((0,.30,s.sz-.035),(.30,.95,.07),PD(),None,.022); [gear.box((0,y,(s.sz-.07)/2),(.36,.06,s.sz-.07),FR()) for y in(.02,.62)]
    def body(s,F,t=0): H=V((0,.02,s.sz+.095)); return dict(pelvis=H,pelvisR=rot(X,40),chestR=rot(X,72),headR=rot(X,52),ankle=V((.10,-F.thigh*.90,F.ankle.z)),footR=rot(Z,6),knee=V((.03,-1,1.2)),clav=(0,0))
    def pose(s,F,t):
        p=s.body(F); a=math.radians(lerp(4,80,t)); b=a-math.radians(12); fk(F,p,V((math.sin(a),-.14,-math.cos(a))),V((math.sin(b),-.22,-math.cos(b))),Y); return s.done(F,p)
class Scaption(Arms):
    """arms raised half way between the front and the side, thumbs up"""
    prim=['side_delts','front_delts']; sec=['neck_traps']; cam=CAM(30,6,.94,4.5)
    def pose(s,F,t):
        p=s.body(F); p['clav']=(lerp(0,6,t),0); a=math.radians(lerp(9,96,t)); c=math.radians(40); d=lambda b:V((math.sin(b)*math.cos(c),-math.sin(b)*math.sin(c),-math.cos(b))); fk(F,p,d(a),d(a+.05),Y if t<.02 else (V((0,0,-1))*math.sin(a)+V((math.cos(c),-math.sin(c),0))*-math.cos(a)*0+Y*math.cos(a))); return s.done(F,p)
class SideFront(Arms):
    """up at the sides, across to the front, down"""
    prim=['side_delts','front_delts']; sec=['neck_traps']; cam=CAM(30,8,.96,4.6); lift='cycle'
    K=keys([(0,dict(a=8,c=4)),(.05,dict(a=8,c=4)),(.36,dict(a=87,c=12)),(.42,dict(a=87,c=14)),(.62,dict(a=87,c=88)),(.67,dict(a=87,c=90)),(.95,dict(a=8,c=60)),(1,dict(a=8,c=4))],False)
    def glow(s,u): return .55+.45*clamp((s.K('a',u)-8)/60)
    def pose(s,F,u):
        p=s.body(F); a=math.radians(s.K('a',u)); c=math.radians(s.K('c',u)); d=lambda b:V((math.sin(b)*math.cos(c),-math.sin(b)*math.sin(c),-math.cos(b)))
        back=V((math.sin(c),math.cos(c),0)); fk(F,p,d(a),d(a+.04),back); return s.done(F,p)
class PlateRaise(Bare):
    """both hands hold a plate at its sides"""
    prim=['front_delts']; sec=['side_delts']; cam=CAM(48,6,.94,4.3); lift='first'; hi=94
    def scene(s,F): measure(F); s.r=.165; s.pl=plate(s.r)
    def pose(s,F,t):
        p=stand(F); p['clav']=(0,5); S=shoulder(F,p); a=lerp(14,s.hi,t); d=sag(a); L=math.sqrt((reach(F)*.965)**2-(s.r+.0-S.x)**2); c=V((0,S.y,S.z))+d*L; p.update(grip=c+X*s.r,hl=(rot(X,-a)@Y),hd=d,elbow=V((1,.15,-.35)),r=.020,curl=(42,70,44))
        for _ in range(4): F.solve(p); v=(F.wrp-F.elp).normalized(); l=p['hl']; p['hd']=(v-l*v.dot(l)).normalized()
        s.c=c; s.d=d; return s.done(F,p)
    def move(s,F,t): n=X.cross(s.d); s.pl.matrix_world=Matrix.Translation(s.c)@Matrix((X,-n,s.d)).transposed().to_4x4()
class Svend(Bare):
    """a plate squeezed between the palms, pushed straight out"""
    prim=['chest']; sec=['front_delts','triceps']; cam=CAM(44,8,1.02,4.2,-.12); lift='first'
    def scene(s,F): measure(F); s.pl=plate(.12,.04)
    def pose(s,F,t):
        p=stand(F); p['clav']=(0,lerp(2,12,t)); S=shoulder(F,p); y=lerp(F.front-.15,S.y-math.sqrt((F.arm+F.handlen*.5)**2-S.x**2)*.96,t); c=V((0,y,F.sh.z-.10)); l=nrm(0,0,-1); p.update(wrist=c+V((.036,.105,-.02)),hd=nrm(-.06,-.90,.35),hl=nrm(0,-.35,-.94),elbow=V((1,.2,-.55)),curl=(2,4,3),thumb=((.75,-.60,.05),(.85,-.45,.05),(.92,-.3,.02))); s.c=c; return s.done(F,p)
    def move(s,F,t): s.pl.matrix_world=Matrix.Translation(s.c)@rot(Z,90).to_4x4()
# ------------------------------------------------ triceps with a dumbbell
class OverheadDB(Arms):
    """one dumbbell held in both hands behind the head"""
    prim=['triceps']; sec=[]; cam=CAM(62,6,1.12,4.6)
    def setup(s,F): s.db=gear.dumbbell(); s.scene(F)
    def pose(s,F,t):
        p=s.body(F); p['clav']=(11,2); S=shoulder(F,p); u=nrm(.10,-.12,1); e=S+u*F.ua; b=math.radians(lerp(120,12,t)); d=V((0,math.sin(b),math.cos(b))); n=V((0,-math.cos(b),math.sin(b))); c=V((0,e.y,e.z))+d*(F.fa+.075)
        p.update(wrist=c+V((.052,0,0))-d*.075,hd=(d+V((-.42,0,0))).normalized(),hl=-n,elbow=u,curl=(26,40,26),thumb=REST['thumb']); s.c=c+d*.0; s.d=d; s.t=t; D=F.solve(p); s.check=dict(elbow_deg=ang(F.shp,F.elp,F.wrp)); return D
    def gearpose(s,F,t): gear.along(s.db,s.c+s.d*.02-Z*.055,Z)
class SeatedOverheadDB(OverheadDB): seated=True; cam=CAM(62,7,.92,4.4)
class OneOverhead(Solo,Arms):
    prim=['triceps']; sec=[]; cam=CAM(150,6,1.12,4.6)
    def pose(s,F,t):
        p=s.body(F); p['clav']=(12,0); u=nrm(.10,-.06,1); b=math.radians(lerp(116,8,t)); f=V((lerp(-.50,.0,t),math.sin(b),math.cos(b))); fk(F,p,u,f,X); q=onhip(F,dict(s.body(F),clav=(0,0))); return s.two(F,p,q)
# ================================================= benches
class Decline(Press):
    """head lower than the hips, the feet hooked behind a roller"""
    inc=-20; cam=CAM(140,30,.66,4.9,.0); low=-.17; y0=-.30
    def bz(s,F): return .62
    def legs(s,F,p):
        k=p["pelvis"]+V((.10,-F.thigh*.96,F.thigh*.10)); a=math.radians(28); A=k+V((0,-math.sin(a)*.6,-math.cos(a)))*F.shin*.94; p.update(ankle=A,footR=rot(X,-6),toeR=rot(X,-6),knee=V((.05,-.6,1))); return p
    def body(s,F): return s.legs(F,Press.body(s,F))
    def scene(s,F): Press.scene(s,F); hook(s,F)
def hook(s,F):
    """knee and foot rollers at the end of a decline bench"""
    p=s.body(F); F.solve(dict(p,wrist=V((.3,0,.8)),hd=-Z,hl=X,elbow=Y)); k=F.kneep; A=p['ankle']; u=(k-A).normalized(); n=V((0,-u.z,u.y)); n=n if n.y<0 else -n; c=V((0,k.y,k.z))-n*.095-u*.05; f=V((0,A.y,A.z))+n*.085+u*.075; pa=[gear.cyl(q-X*.23,q+X*.23,.045,PD(),None,.01) for q in(c,f)]; fr=FR(); b=V((0,s.y0-.12,.50)); gear.stretch(gear.rod(.024,fr),c,b); gear.stretch(gear.rod(.020,fr),c,V((0,c.y-.02,.05))); gear.box((0,c.y-.02,.03),(.5,.08,.06),fr); gear.stretch(gear.rod(.014,fr),c+X*.21,f+X*.21); gear.stretch(gear.rod(.014,fr),c-X*.21,f-X*.21)
class DeclineDB(DBBench):
    inc=-20; cam=CAM(114,30,.62,4.4,.0); y0=-.30; bz=Decline.bz; legs=Decline.legs
    def body(s,F): return s.legs(F,DBBench.body(s,F))
    def scene(s,F): DBBench.scene(s,F); hook(s,F)
class DeclineFly(Fly):
    inc=-20; cam=DeclineDB.cam; y0=-.30; bz=Decline.bz; legs=Decline.legs; scene=DeclineDB.scene
    def body(s,F): return s.legs(F,Fly.body(s,F))
class DeclineSkull(Skull):
    inc=-20; cam=CAM(62,14,.68,4.9,.06); y0=-.30; bz=Decline.bz; legs=Decline.legs; scene=Decline.scene
    def body(s,F): return s.legs(F,Press.body(s,F))
class SmithFrame:
    """the bar runs on two rails"""
    def rails(s,F):
        s.fix=False; fr=FR(); s.rl=[gear.cyl((k*.60,0,.03),(k*.60,0,2.15),.016,ST()) for k in(1,-1)]+[gear.box((k*.60,.0,.03),(.08,.9,.06),fr) for k in(1,-1)]+[gear.box((0,0,2.15),(1.30,.07,.07),fr)]
    def move(s,F,t):
        if not s.fix:
            s.fix=True
            for o in s.rl: o.location.y+=s.barp.y
class SmithPress(SmithFrame,Press):
    cam=CAM(54,30,.90,6.0,.06); plate=.20
    def smith(s,F): s.rails(F)
    def pose(s,F,t):
        p=s.body(F); S=shoulder(F,p); gx=F.sh.x+s.gx; L=reach(F)*.985; c=F.chest@V((0,F.front-.018,F.sh.z+s.low)); g=V((gx,c.y,lerp(S.z+math.sqrt(L*L-s.gx**2-(S.y-c.y)**2),c.z,t))); bar(F,p,g,X,V(s.flare),-6); return s.done(F,p)
class SmithIncline(SmithPress): inc=32; cam=CAM(48,16,.92,5.7,.02); low=-.06; prim=['chest','front_delts']; sec=['triceps']; y0=-.12
class SmithShoulder(SmithFrame,MilitaryPress):
    seated=True; cam=CAM(34,8,1.02,5.8)
    def scene(s,F): MilitaryPress.scene(s,F); s.rails(F)
    def pose(s,F,t):
        p=seat(F,s.sz,0,-5); p['clav']=(lerp(0,12,t),0); S=shoulder(F,p); gx=F.sh.x+.10; y=F.chest@V((0,F.front,F.sh.z-.02)); y=min(y.y-.05,S.y-.17); L=reach(F)*.98; z=lerp(S.z+.045,S.z+math.sqrt(L*L-(gx-S.x)**2-(S.y-y)**2),t); bar(F,p,(gx,y,z),X,V((.55,-.75,-1)),-8); return s.done(F,p)
class NeckPress(WidePress): low=-.005; flare=(1,-.05,-.9)
class InclineNeutral(DBNeutral): inc=32; cam=DBIncline.cam; prim=['chest','front_delts']; sec=['triceps']
class SqueezePress(DBBench):
    """the dumbbells touch the whole way"""
    prim=['chest','triceps']; sec=['front_delts']; cam=CAM(40,28,.62,4.5,.10)
    def pose(s,F,t):
        p=s.body(F); S=shoulder(F,p); L=reach(F)*.97; x=.062; top=S.z+math.sqrt(L*L-(S.x-x)**2); c=F.chest@V((0,F.front-.075,F.sh.z-.12)); g=V((x,lerp(S.y-.02,c.y,t),lerp(top,c.z,t))); p.update(grip=g,hl=-Y,elbow=V((.55,-.9,-.9)),curl=FLAT,r=.0145,hd=Z)
        for _ in range(5): F.solve(p); v=(F.wrp-F.elp).normalized(); v=v+Y*0; v=V((v.x,0,v.z)).normalized(); p['hd']=v
        return s.done(F,p)
class OneBench(Solo,DBBench):
    cam=CAM(112,30,.62,4.6,.02); lift='up'; prim=['chest']; sec=['triceps','front_delts']
    def rest(s,F,p):
        p.pop('grip',None); F.solve(dict(p,wrist=V((.3,0,.8)),hd=-Z,hl=X,elbow=Y)); w=F.chest@V((.10,F.belly-.045,F.sh.z-.33)); p.update(wrist=w+V((.02,0,0)),hd=nrm(-.75,-.45,-.22),hl=nrm(.45,-.85,.1),elbow=V((1,.1,-.6)),curl=(14,20,12),thumb=REST['thumb'],clav=(0,0)); return p
def short(s,F):
    """the bench ends just behind the head"""
    supine(F,s.bz(F),s.inc,s.y0); b,R,n,d=F.pad; gear.bench(b,R,n,up=.76 if F.sh.z>1.36 else .70)
class Pullover(DBBench):
    """one dumbbell in both hands, from over the chest to behind the head"""
    prim=['chest','lats']; sec=['triceps']; cam=CAM(66,14,.68,5.0,.22); lift='up'; bend=(16,24); lo=-30
    def setup(s,F): s.db=gear.dumbbell(); short(s,F)
    def pose(s,F,t):
        p=s.body(F); p['clav']=(lerp(0,8,t),4); S=shoulder(F,p); a=math.radians(lerp(94,s.lo,t)); k=lerp(*s.bend,t); d=V((0,math.cos(a),math.sin(a))); R=math.sqrt(F.ua**2+F.fa**2+2*F.ua*F.fa*math.cos(math.radians(k)))*.985; c=V((0,S.y,S.z))+d*math.sqrt(R*R-(S.x-.055)**2); n=X.cross(d)
        p.update(wrist=c+X*.055,hd=(d*1-X*.45).normalized(),hl=-n,elbow=V((.7,0,0))+n*.9,curl=(26,40,26),thumb=REST['thumb']); s.c=c+d*.085; s.d=d; return s.done2(F,p)
    def done2(s,F,p): D=F.solve(p); s.check=dict(elbow_deg=ang(F.shp,F.elp,F.wrp)); return D
    def gearpose(s,F,t): gear.along(s.db,s.c,s.d)
class PulloverBent(Pullover): bend=(48,74); lo=-24
class BarPullover(Press):
    ez=True; prim=['chest','lats']; sec=['triceps']; cam=CAM(66,14,.68,5.0,.22)
    def scene(s,F): short(s,F)
    def pose(s,F,t):
        p=s.body(F); p['clav']=(lerp(0,8,t),4); S=shoulder(F,p); a=math.radians(lerp(94,-20,t)); k=lerp(40,66,t); d=V((0,math.cos(a),math.sin(a))); L=F.fa+F.handlen*.84; R=math.sqrt(F.ua**2+L**2+2*F.ua*L*math.cos(math.radians(k)))*.99; c=V((0,S.y,S.z))+d*math.sqrt(R*R-(S.x-.135)**2); n=X.cross(d); bar(F,p,(.135,c.y,c.z),X,V((.7,0,0))+n*.9,-4,d); return s.done(F,p)
VAR={'Dumbbell_Alternate_Bicep_Curl':AltCurl,'Alternate_Hammer_Curl':AltHammer,'Alternate_Incline_Dumbbell_Curl':AltIncline,'Standing_Alternating_Dumbbell_Press':AltPress,'Front_Dumbbell_Raise':AltFront,'Dumbbell_One-Arm_Shoulder_Press':OnePress,'One-Arm_Side_Laterals':OneLateral,'Cross_Body_Hammer_Curl':CrossHammer,'Zottman_Curl':Zottman,'Concentration_Curls':Concentration,
'Two-Arm_Dumbbell_Preacher_Curl':PreacherDB,'Preacher_Hammer_Dumbbell_Curl':PreacherHammer,'Reverse_Barbell_Preacher_Curls':PreacherReverse,'Machine_Preacher_Curls':PreacherMachine,'Wide-Grip_Standing_Barbell_Curl':WideCurl,'Drag_Curl':DragCurl,'Spider_Curl':SpiderCurl,'Dumbbell_Incline_Row':InclineRow,'Dumbbell_Lying_Rear_Lateral_Raise':InclineRearDelt,'Bent_Over_Two-Dumbbell_Row_With_Palms_In':RowNeutral,'Barbell_Rear_Delt_Row':RearDeltRow,'Seated_Bent-Over_Rear_Delt_Raise':SeatedRear,'Dumbbell_Scaption':Scaption,'Side_Laterals_to_Front_Raise':SideFront,'Front_Plate_Raise':PlateRaise,'Svend_Press':Svend,
'Standing_Dumbbell_Triceps_Extension':OverheadDB,'Seated_Triceps_Press':SeatedOverheadDB,'Dumbbell_One-Arm_Triceps_Extension':OneOverhead,'Decline_Barbell_Bench_Press':Decline,'Decline_Dumbbell_Bench_Press':DeclineDB,'Decline_Dumbbell_Flyes':DeclineFly,'Decline_EZ_Bar_Triceps_Extension':DeclineSkull,'Smith_Machine_Bench_Press':SmithPress,'Smith_Machine_Incline_Bench_Press':SmithIncline,'Smith_Machine_Overhead_Shoulder_Press':SmithShoulder,'Neck_Press':NeckPress,'Hammer_Grip_Incline_DB_Bench_Press':InclineNeutral,'Close-Grip_Dumbbell_Press':SqueezePress,'One_Arm_Dumbbell_Bench_Press':OneBench,'Straight-Arm_Dumbbell_Pullover':Pullover,'Bent-Arm_Dumbbell_Pullover':PulloverBent,'Bent-Arm_Barbell_Pullover':BarPullover}
VARIATIONS={'fedb:'+k:v for k,v in VAR.items()}
