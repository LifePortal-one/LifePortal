"""The fourth hundred, part one: kettlebells, resistance bands and cardio machines."""
from variations5 import *
def hand(F,side):
    """where a hand holds, and its directions: along the fingers, thumb to little finger, out of the palm"""
    W=F.D['wrist.'+side]; f=(lambda v:v) if side=='L' else mirror; R=W.to_3x3(); g=W@f(F.grip(.0145,.84,.013)); return g,(R@f(F.hd)).normalized(),(R@f(F.hl)).normalized(),(R@f(F.hn)).normalized()
def bellpose(F,o,side):
    """hangs from the handle; with the hand upright it lies against the back of the forearm"""
    g,d,l,n=hand(F,side); a=-Z-l*(-Z).dot(l); a=a.normalized() if a.length>.05 else -n; b=(-n*.97-d*.25).normalized(); w=clamp((d.z+.05)/.6); w=w*w*(3-2*w); c=(a*(1-w)+b*w).normalized(); c=(c-l*c.dot(l)).normalized(); z=-c; o.matrix_world=Matrix.Translation(g)@Matrix((l,z.cross(l),z)).transposed().to_4x4()
class Bell:
    """put before a dumbbell class: kettlebells in the hands named by sides"""
    sides='LR'
    def setup(s,F): s.kb=[kettlebell() for _ in s.sides]; s.g=[]; s.scene(F); F.only=getattr(s,'only',0) if len(s.sides)==1 else 0
    def gearpose(s,F,t): [bellpose(F,o,k) for o,k in zip(s.kb,s.sides)]; s.move(F,t)
def onthigh(F,p):
    """bent over, the hand leans on the thigh above the knee"""
    p.pop('grip',None); F.solve(dict(p,wrist=V((.3,0,.8)),hd=-Z,hl=X,elbow=Y)); k,h=F.kneep,F.hipp; u=(k-h).normalized(); n=X.cross(u); n=n if n.y<0 or n.z>0 else -n; p.update(wrist=k.lerp(h,.36)+n*.085,hd=(u-n*.25).normalized(),hl=X,elbow=V((1,.3,.2)),curl=(14,20,12),thumb=PALM['thumb']); return p
# ================================================= kettlebells
class KBRow(Bell,RowNeutral): prim=['mid_back']; sec=['lats','biceps']
class KBRowAlt(Bell,Duo,RowNeutral): prim=['mid_back']; sec=['lats','biceps']
class KBRowOne(Bell,Solo,RowNeutral):
    sides='L'; prim=['mid_back']; sec=['lats','biceps']; cam=CAM(112,14,.80,4.6,-.10)
    def rest(s,F,p): return onthigh(F,dict(p,clav=(0,2)))
RACK=(nrm(.30,-.52,-.80),nrm(-.34,-.04,1))
class _KBPress(Arms):
    """from the rack at the shoulders to straight arms"""
    prim=['front_delts','side_delts']; sec=['triceps']; cam=CAM(30,6,1.04,4.9)
    def pose(s,F,t):
        p=s.body(F); p['clav']=(lerp(0,12,t),0); fk(F,p,vslerp(RACK[0],nrm(.14,-.05,1),t),vslerp(RACK[1],nrm(-.04,0,1),t),vslerp(-Y,nrm(1,-.35,0),t*.85)); return s.done(F,p)
class KBPress(Bell,_KBPress): pass
class KBPressAlt(Bell,Duo,_KBPress): pass
class KBPressSeated(Bell,_KBPress): seated=True; cam=CAM(32,7,.86,4.5)
class KBSeesaw(Bell,Duo,_KBPress):
    """one goes up as the other comes down"""
    def halves(s,u): a=.5-.5*math.cos(2*math.pi*u); a=ease01(a); return a,1-a
    def glow(s,u): return .85
class KBArnold(Bell,Solo,Arnold): sides='L'; seated=False; cam=CAM(30,6,1.04,4.7)
class KBSidePress(Bell,Solo,_KBPress):
    """the elbow goes out to the side and up"""
    sides='L'; cam=CAM(20,6,1.04,4.7)
    def pose(s,F,t):
        p=s.body(F); p['clav']=(lerp(0,12,t),0); m=nrm(1,-.12,.05); u=vslerp(nrm(.50,-.40,-.80),m,t*2) if t<.5 else vslerp(m,nrm(.16,-.02,1),t*2-1); fk(F,p,u,vslerp(nrm(-.28,-.03,1),nrm(-.04,0,1),t),vslerp(nrm(.3,-1,0),nrm(1,-.1,0),clamp(t*1.4))); q=onhip(F,dict(s.body(F),clav=(0,0))); return s.two(F,p,q)
class KBFloorAlt(Bell,Duo,DBFloor): scene=DBFloor.scene
class KBFloorOne(Bell,Solo,DBFloor):
    sides='L'; lift='up'
    def rest(s,F,p): p.pop('grip',None); S=shoulder(F,p); p.update(ARMS_DOWN(F,S.y-F.arm*.92)); return p
class KBFrontSquat(Bell,SquatBase,DB):
    leanmax=22; x=.19; toe=20; prim=['quads']; sec=['glutes','hamstrings']; cam=CAM(35,8,.84,4.6,0)
    def scene(s,F): measure(F)
    def load(s,F,p): return shoulder(F,p).y-.07
    def pose(s,F,t): p=s.legs(F,t); R=p['chestR']; fk(F,p,R@RACK[0],R@RACK[1],R@-Y); return s.done(F,p)
class KBThruster(Bell,SquatBase,DB):
    """a front squat that ends in a press overhead"""
    lift='cycle'; leanmax=22; x=.19; toe=20; prim=['front_delts','side_delts']; sec=['quads','glutes','triceps']; cam=CAM(33,7,1.0,5.2,0); load=KBFrontSquat.load
    K=keys([(0,dict(q=0,h=0)),(.06,dict(q=0,h=0)),(.34,dict(q=1,h=0)),(.38,dict(q=1,h=0)),(.58,dict(q=0,h=.25)),(.70,dict(h=1,q=0)),(.78,dict(h=1)),(1,dict(q=0,h=0))],False)
    def scene(s,F): measure(F)
    def glow(s,u): return .60+.40*clamp((u-.36)/.08)*(1-clamp((u-.76)/.1))
    def pose(s,F,u):
        q,t=clamp(s.K('q',u)),clamp(s.K('h',u)); p=s.legs(F,q); R=p['chestR']; p['clav']=(lerp(0,12,t),0); fk(F,p,vslerp(R@RACK[0],nrm(.14,-.05,1),t),vslerp(R@RACK[1],nrm(-.04,0,1),t),vslerp(R@-Y,nrm(1,-.35,0),t*.85)); return s.done(F,p)
class KBOverSquat(Bell,SquatBase,Two):
    """one kettlebell held overhead through the squat"""
    sides='L'; lift='up'; K=74; leanmax=22; x=.21; toe=22; prim=['quads']; sec=['glutes','hamstrings','front_delts','side_delts']; cam=CAM(32,8,1.04,5.4,0)
    def scene(s,F): measure(F)
    def move(s,F,t): pass
    def load(s,F,p): return shoulder(F,p).y-.0
    def pose(s,F,t):
        p=s.legs(F,t); q=other(p); p['clav']=(12,-2); fk(F,p,nrm(.12,.02,1),nrm(.0,.02,1),nrm(1,-.4,0)); a=lerp(20,74,t); fk(F,q,sag(a,.30),sag(a+8,.10),rot(X,-a)@Y); q.update(REST); return s.both(F,p,q)
class KBOneLeg(Bell,OneLegRDL):
    """the bell in the hand of the side whose leg goes back"""
    sides='R'
    def setup(s,F): s.kb=[kettlebell()]; measure(F); F.only=1
    def both(s,F,p,q): q.update(curl=FLAT); q.pop('thumb',None); return Two.both(s,F,p,q)
    def move(s,F,t): pass
class KBSumoPull(Bare):
    """wide stance, both hands on one bell, up to the chest with high elbows"""
    prim=['neck_traps']; sec=['side_delts','glutes','quads','hamstrings','adductors']; cam=CAM(26,8,.86,4.8,-.05); lift='first'
    def scene(s,F): measure(F); s.kb=kettlebell()
    def pose(s,F,t):
        a=ease01(t/.72); b=ease01((t-.35)/.65); p=bent(F,lerp(104,176,a),lerp(40,0,a),lambda F,p:shoulder(F,p).y*.7+p['pelvis'].y*.3-.0,x=.30,toe=34,knee_out=3); p['clav']=(lerp(0,10,b),2); S=shoulder(F,p); L=reach(F)*.985; gx=.036; dy=lerp(.02,.16,a); low=V((gx,S.y-dy,S.z-math.sqrt(L*L-(S.x-gx)**2-dy*dy))); hi=V((gx,S.y-.22,S.z-.06)); g=low.lerp(hi,b); s.c=V((0,g.y,g.z)); s.t=b
        p.update(grip=g,hl=X,elbow=vslerp(nrm(.6,.5,-.3),nrm(1,-.05,.45),b),r=.015,curl=FLAT,hd=vslerp((low-S).normalized(),nrm(0,-.45,-.9),b)); return s.done(F,p)
    def move(s,F,t): r=rot(X,lerp(6,-26,s.t)); s.kb.matrix_world=Matrix.Translation(s.c)@r.to_4x4()
class KBWindmill(Two):
    """the left arm stays straight up while the trunk goes down over the right leg"""
    prim=['obliques']; sec=['glutes','hamstrings','side_delts']; cam=CAM(8,7,.98,5.2,0,.02); lift='up'
    def scene(s,F): s.kb=kettlebell(); F.only=0
    def tilt(s,a):
        a=math.radians(a); u=V((-math.sin(a),-.34*math.sin(a),math.cos(a))).normalized(); x=V((math.cos(a),-.10*math.sin(a),math.sin(a))); x=(x-u*x.dot(u)).normalized(); return Matrix((x,u.cross(x),u)).transposed()
    def pose(s,F,t):
        a=lerp(0,80,t); L=(F.thigh+F.shin)*.9985; p=dict(pelvis=V((lerp(0,.13,t),F.ankle.y+lerp(-.01,.05,t),F.ankle.z+L)),pelvisR=s.tilt(a*.46),chestR=s.tilt(a),headR=s.tilt(a*.8),knee=V((.1,-1,0)),clav=(12,0),**foot(F,.27,F.ankle.y,0,0,14)); q=other(p); q.update(clav=(-4,4)); fit(F,p); fit(F,q); m=min(p['pelvis'].z,q['pelvis'].z); p['pelvis'].z=m; q['pelvis'].z=m; fit(F,p); fit(F,q); m=min(p['pelvis'].z,q['pelvis'].z); p['pelvis'].z=q['pelvis'].z=m
        fk(F,p,nrm(.02,.0,1),nrm(0,0,1),nrm(1,-.5,0)); fk(F,q,vslerp(nrm(.20,-.10,-1),nrm(.06,-.05,-1),t),vslerp(nrm(.05,-.14,-1),nrm(.04,-.06,-1),t),vslerp(Y,X,t)); q.update(REST); return s.both(F,p,q)
    def gearpose(s,F,t): bellpose(F,s.kb,'L')
# ================================================= resistance bands
def BAND(): return gear.mat('Band',(.62,.10,.07),.5)
def post(x,y,h=2.05):
    fr=FR(); gear.box((x,y,h/2),(.08,.08,h),fr,None,.012); gear.box((x,y,.03),(.42,.42,.06),fr)
class Tube:
    """an elastic with two handles; it runs from anchor(F) (for the left hand) to the hands"""
    sides='LR'; under=True
    def setup(s,F):
        measure(F); m=BAND(); s.g=[]; s.han=[gear.rod(.0155,RB()) for _ in s.sides]; s.tb=[gear.rod(.009,m) for _ in s.sides]; s.cr=[gear.rod(.0055,m) for _ in range(2*len(s.sides))]; s.scene(F); s.fix(F)
        if len(s.sides)==1: F.only=1
    def fix(s,F):
        if s.under: a=s.anchor(F); gear.cyl(mirror(a),a,.009,BAND())
    def anchor(s,F): return V((getattr(s,'x',.11)+.035,F.ball.y+.055,.010))
    def gearpose(s,F,t):
        for i,k in enumerate(s.sides):
            f=(lambda v:v) if k=='L' else mirror; g,d,l,n=hand(F,k); A=f(s.anchor(F)); a,b=g-l*.052,g+l*.052; J=g+(A-g).normalized()*.11; gear.stretch(s.han[i],a,b); gear.stretch(s.cr[2*i],a,J); gear.stretch(s.cr[2*i+1],b,J); gear.stretch(s.tb[i],J,A)
        s.move(F,t)
    def move(s,F,t): pass
class BandPress(Tube,DBPress): cam=CAM(30,6,1.0,5.0); ua=nrm(.80,-.42,-.50)
class BandLateral(Tube,LateralRaise): pass
class BandUpright(Tube,DBUpright): prim=['neck_traps']; sec=['side_delts','biceps']
class BandSquat(Tube,SquatBase,DB):
    leanmax=24; x=.19; toe=20; prim=['quads']; sec=['glutes','hamstrings','calves']; cam=CAM(35,8,.84,4.6,0)
    def scene(s,F): pass
    def load(s,F,p): return shoulder(F,p).y-.05
    def pose(s,F,t): p=s.legs(F,t); R=p['chestR']; fk(F,p,R@nrm(.62,-.52,-.62),R@nrm(-.10,-.02,1),R@nrm(1,-.35,0)); return s.done(F,p)
class BandCalf(Tube,BodyCalf):
    sz=0
    def scene(s,F): BodyCalf.scene(s,F)
    def arms(s,F,p): fk(F,p,nrm(.62,-.52,-.62),nrm(-.10,-.02,1),nrm(1,-.35,0))
    def anchor(s,F): return V((.135,F.ball.y+.02,.010))
class BandMorning(Tube,SquatBase,DB):
    """the band runs from under the feet over the back of the neck"""
    prim=['hamstrings']; sec=['glutes','lower_back']; cam=CAM(112,10,.88,4.8,-.05); top=174; K=160; leanmax=72; x=.14; toe=10
    def scene(s,F): s.nk=[gear.rod(.009,BAND()) for _ in(0,1)]
    def load(s,F,p): return shoulder(F,p).y*.55+p['pelvis'].y*.45-.02
    def pose(s,F,t): p=s.legs(F,t); R=p['chestR']; p['clav']=(4,2); fk(F,p,R@nrm(.42,-.55,-.85),R@nrm(-.34,-.02,1),R@nrm(.6,-1,0)); return s.done(F,p)
    def move(s,F,t):
        n=F.chest@V((0,F.h('neck01').y+.075,F.sh.z+.070))
        for i,k in((0,'L'),(1,'R')): gear.stretch(s.nk[i],hand(F,k)[0],n)
class BandBackFly(Tube,Arms):
    """arms open against a band fixed in front"""
    under=False; prim=['rear_delts']; sec=['mid_back','triceps']; cam=CAM(140,14,1.06,5.0,-.30); back=True
    def scene(s,F): Arms.scene(s,F); s.A=V((.0,-1.32,F.sh.z)); post(0,-1.36)
    def anchor(s,F): return s.A+X*.02
    def pose(s,F,t):
        p=stand(F,lean=-2); p['clav']=(0,lerp(9,-11,t)); a=math.radians(lerp(9,82,t)); b=a-.07; fk(F,p,V((math.sin(a),-math.cos(a),.0)),V((math.sin(b),-math.cos(b),.02)),-Z); return s.done(F,p)
class BandCross(Tube,DB):
    """from two posts behind, the arms sweep down and together"""
    under=False; prim=['chest']; sec=['front_delts','biceps']; cam=CAM(24,8,1.05,6.0,.0); lift='first'
    def scene(s,F): [post(k*.95,.95) for k in(1,-1)]
    def anchor(s,F): return V((.93,.91,1.72))
    def pose(s,F,t): return Crossover.pose(s,F,t)
class BandOverTri(Tube,Arms):
    prim=['triceps']; sec=[]; cam=CAM(74,6,1.06,4.9)
    def anchor(s,F): return V((.10,F.ankle.y+.075,.010))
    def pose(s,F,t):
        p=stand(F,lean=2); p['clav']=(11,0); b=math.radians(lerp(112,10,t)); fk(F,p,nrm(.14,-.10,1),V((-.05*(1-t),math.sin(b),math.cos(b))),X); return s.done(F,p)
class BandSkull(Tube,DBSkull):
    under=False; cam=CAM(62,14,.70,5.2,.30)
    def scene(s,F): DBBench.scene(s,F); S=shoulder(F,s.body(F)); s.A=V((.0,S.y+1.02,s.bz(F)+.10)); post(0,s.A.y+.04,1.2)
    def anchor(s,F): return s.A+X*.02
class BandExternal(CableExternal):
    sx=-1.0; sg=-1
    def station(s,F): s.m=BAND(); post(s.sx,s.ty); return dict(pul=V((s.sx-math.copysign(.045,s.sx),s.ty,F.el.z-.02)))
    def scene(s,F): F.only=1; s.T=s.station(F); s.han=gear.rod(.0155,RB()); s.ro=[gear.rod(.0055,s.m) for _ in(0,1)]; s.tb=gear.rod(.009,s.m)
    def gearpose(s,F,t): g=s.g; a,b=g-s.ax*.052,g+s.ax*.052; P=s.T['pul']; J=g+(P-g).normalized()*.11; gear.stretch(s.han,a,b); gear.stretch(s.ro[0],a,J); gear.stretch(s.ro[1],b,J); gear.stretch(s.tb,J,P)
class BandInternal(BandExternal): prim=['front_delts']; sx=1.12; ty=-.10; a0,a1=58,-50; cam=CableInternal.cam
class BandLeg(Two):
    """standing on the right leg, a band around the left ankle; the straight leg moves"""
    only=1; lift='first'; a0,a1=-20,36; side=0; py=-1.0; px=.06
    def scene(s,F): F.only=1; post(s.px,s.py,1.0); m=BAND(); s.st=gear.rod(.050,m,48); s.tb=[gear.rod(.007,m) for _ in(0,1)]
    def pose(s,F,t):
        ln=s.lean(t); H=V((-.03,-.0,F.ankle.z+(F.thigh+F.shin)*.985)); p=dict(pelvis=H,pelvisR=rot(X,ln*.7),chestR=rot(X,ln),headR=rot(X,ln*.4),knee=V((0,-1,0)),clav=(0,0)); q=other(p,**foot(F,.09,F.ankle.y,0,0,6)); a=math.radians(lerp(s.a0,s.a1,t)); h=H+p['pelvisR']@V((F.hip.x,0,0)); d=s.dir(a); A=h+d*(F.thigh+F.shin)*.985; A.z=max(A.z,.115); s.A=A; s.d=(h-A).normalized(); g=math.degrees(a) if not s.side else 0; p.update(ankle=A,footR=rot(X,g+4),toeR=rot(X,g+4)); fit(F,q); onhip(F,p); onhip(F,q); return s.both(F,p,q)
    def lean(s,t): return lerp(3,15,t)
    def dir(s,a): return V((.03,math.sin(a),-math.cos(a))).normalized()
    def gearpose(s,F,t):
        c=s.A+s.d*.045; gear.stretch(s.st,c-s.d*.02,c+s.d*.02); P=V((s.px,s.py+math.copysign(.04,-s.py),.14)); n=(P-c).cross(Z).normalized()*.045
        if s.side: P=V((s.px-.045,s.py,.14)); n=Y*.045
        for i,k in((0,1),(1,-1)): gear.stretch(s.tb[i],c+n*k,P)
class BandHipExt(BandLeg): prim=['glutes']; sec=['hamstrings']; cam=CAM(82,7,.84,5.0,-.20)
class BandHipFlex(BandLeg):
    prim=['quads']; sec=[]; a0,a1=16,-52; py=.95; cam=CAM(62,7,.84,5.0,.15)
    def lean(s,t): return lerp(1,-3,t)
class BandHipIn(BandLeg):
    """the leg crosses in front of the other one"""
    prim=['adductors']; sec=[]; side=1; a0,a1=26,-17; px=1.15; py=-.05; cam=CAM(12,7,.84,5.0,0,.25)
    def lean(s,t): return 0
    def dir(s,a): return V((math.sin(a),-.13-.10*clamp(-a*4),-math.cos(a))).normalized()
# ================================================= cardio machines
class Bike(Two):
    """crank turns once per repetition; the feet stay on the pedals"""
    prim=['quads']; sec=['calves','glutes','hamstrings']; cam=CAM(66,8,.84,5.0,-.22); lift='cycle'; reps=3; r=.165; cy=-.20; cz=.31; ln=22; w=.105
    def glow(s,u): return .9
    def seatpos(s,F): k=size(F); L=(F.thigh+F.shin)*.965; return V((0,0,s.cz-s.r+F.ankle.z+math.sqrt(L*L-(s.cy*k)**2)))
    def scene(s,F):
        k=size(F); s.H=H=s.seatpos(F); s.C=C=V((0,s.cy*k,s.cz)); fr,rb,st=FR(),RB(),ST(); z=H.z-.075; gear.box((0,.035,z-.03),(.17,.25,.06),PD(),None,.028); gear.box((0,-.115,z-.03),(.075,.13,.05),PD(),None,.022); gear.stretch(gear.rod(.028,st),(0,.03,z-.05),(0,.02,.34)); gear.box((0,-.24,.26),(.10,.72,.14),fr,None,.03); gear.cyl((-.045,C.y-.34,.36),(.045,C.y-.34,.36),.25,rb,None,.02,96); gear.cyl((-.05,C.y-.34,.36),(.05,C.y-.34,.36),.10,AC(),None,.004,64); gear.cyl((-.055,C.y,C.z),(.055,C.y,C.z),.075,fr,None,.01,64)
        [gear.box((0,y,.03),(.52,.09,.06),fr) for y in(.24,C.y-.44)]; gear.box((0,(C.y-.20)/2,.045),(.09,abs(C.y)+.62,.05),fr); s.hb=V((.21,-.50*k,H.z+.18)); top=V((0,-.52*k,H.z+.10)); gear.stretch(gear.rod(.030,fr),(0,C.y-.26,.40),top); [gear.stretch(gear.rod(.016,rb),top,V((e*.21,-.45*k,H.z+.13))) for e in(1,-1)]; s.hb=V((.21,-.50*k,H.z+.135)); [gear.stretch(gear.rod(.0165,rb),V((e*.21,-.43*k,H.z+.13)),V((e*.21,-.60*k,H.z+.145))) for e in(1,-1)]; gear.box(top+V((0,-.03,.09)),(.20,.04,.14),fr,None,.014,rot(X,-24)); gear.box(top+V((0,-.004,.098)),(.13,.010,.08),AC(),None,.004,rot(X,-24))
        s.ck=[gear.rod(.013,st) for _ in(0,1)]; s.pd=[gear.box((0,0,0),(.095,.10,.022),rb,None,.006) for _ in(0,1)]
    def pedal(s,u): a=2*math.pi*u; return s.C+V((0,-math.sin(a),math.cos(a)))*s.r
    def step(s,F,u): P=s.pedal(u); a=2*math.pi*u; f=rot(X,9+9*math.sin(a+2.4)); return P,dict(ankle=P+V((s.w,.0,.012))+f@(F.ankle-V((F.ankle.x,F.ball.y+.02,0))),footR=f,toeR=f)
    def hands(s,F,e): e.update(grip=s.hb,hl=nrm(0,-1,.09),elbow=V((.6,.35,-1)),r=.017,curl=FLAT,hd=nrm(0,-.5,-.8))
    def pose(s,F,u):
        P,f=s.step(F,u); P2,f2=s.step(F,u+.5); s.P=[V((s.w,P.y,P.z)),V((-s.w,P2.y,P2.z))]; s.fR=[f['footR'],f2['footR']]; w=1.6*math.sin(2*math.pi*u); p=dict(pelvis=s.H,pelvisR=rot(X,s.ln*.55)@rot(Y,w*.7),chestR=rot(X,s.ln),headR=rot(X,s.ln*.35),knee=V((.03,-1,.5)),clav=(0,4),**f); q=other(p,**f2)
        for e in(p,q):
            s.hands(F,e)
            for _ in range(5): F.solve(e); v=(F.wrp-F.elp).normalized(); l=e['hl']; e['hd']=(v-l*v.dot(l)).normalized()
        return s.both(F,p,q)
    def gearpose(s,F,t):
        for i,k in((0,1),(1,-1)): x=V((k*.060,0,0)); gear.stretch(s.ck[i],V((0,s.C.y,s.C.z))+x,V((0,s.P[i].y,s.P[i].z))+x); s.pd[i].matrix_world=Matrix.Translation(s.P[i])@s.fR[i].to_4x4()
class Recumbent(Bike):
    """leaning back in a seat, the pedals in front"""
    cam=CAM(66,9,.62,5.2,-.42); cz=.42; ln=-22; seat=.44
    def scene(s,F):
        k=size(F); L=(F.thigh+F.shin)*.965; s.H=H=V((0,0,s.seat+.095)); y=-(math.sqrt(L*L-(H.z-s.cz-.05)**2)-s.r)-.02; s.C=C=V((0,y,s.cz)); fr,rb,st=FR(),RB(),ST(); R=rot(X,s.ln); u=R@Z; n=R@-Y; dep=max(F.but-F.hip.y,F.back-F.hip.y); gear.box((0,-.04,s.seat-.035),(.38,.40,.07),PD(),None,.026); gear.box(H+u*.34-n*(dep+.045),(.36,.07,.60),PD(),None,.026,R); gear.box((0,.02,(s.seat-.07)/2),(.10,.16,s.seat-.07),fr); gear.stretch(gear.rod(.022,fr),(0,.12,s.seat-.08),H+u*.30-n*(dep+.09)); gear.box((0,y/2+.05,.05),(.12,abs(y)+.55,.07),fr); [gear.box((0,q,.03),(.54,.09,.06),fr) for q in(.28,y-.36)]
        gear.box((0,y-.10,.32),(.12,.50,.52),fr,None,.05); gear.cyl((-.066,C.y,C.z),(.066,C.y,C.z),.10,rb,None,.01,64); gear.stretch(gear.rod(.026,fr),(0,y-.14,.55),(0,y+.02,1.02*k)); gear.box((0,y+.03,1.06*k),(.30,.05,.20),fr,None,.018,rot(X,-20)); gear.box((0,y+.058,1.067*k),(.20,.010,.12),AC(),None,.004,rot(X,-20)); [gear.stretch(gear.rod(.016,rb),(e*.255,-.10,s.seat+.05),(e*.255,.08,s.seat+.05)) for e in(1,-1)]; [gear.stretch(gear.rod(.014,fr),(e*.255,.0,s.seat+.05),(e*.12,.0,s.seat-.08)) for e in(1,-1)]
        s.ck=[gear.rod(.013,st) for _ in(0,1)]; s.pd=[gear.box((0,0,0),(.095,.10,.022),rb,None,.006) for _ in(0,1)]
    def step(s,F,u): P=s.pedal(u); a=2*math.pi*u; f=rot(X,-62+10*math.sin(a+1.0)); return P,dict(ankle=P+V((s.w,0,0))+f@(F.ankle-V((F.ankle.x,F.ball.y+.02,-.012))),footR=f,toeR=f)
    def hands(s,F,e): e.update(grip=V((.255,-.01,s.seat+.05)),hl=Y,elbow=V((.6,1,.0)),r=.016,curl=FLAT,hd=nrm(0,-.2,-1))
class Elliptical(Two):
    """the feet glide on long pedals, the hands push and pull"""
    prim=['quads']; sec=['glutes','hamstrings','calves']; cam=CAM(66,8,1.02,5.8,-.22); lift='cycle'; reps=2
    def glow(s,u): return .9
    def scene(s,F):
        k=s.k=size(F); fr,rb,st=FR(),RB(),ST(); gear.box((0,-.05,.05),(.12,1.75,.08),fr,None,.02); [gear.box((0,y,.03),(.62,.10,.06),fr) for y in(.80,-.92)]; gear.cyl((-.05,.62,.36),(.05,.62,.36),.27,rb,None,.02,96); gear.cyl((-.056,.62,.36),(.056,.62,.36),.10,AC(),None,.004,64); gear.box((0,.62,.20),(.07,.10,.32),fr); s.pv=V((.24,-.66*k,1.02*k)); gear.stretch(gear.rod(.034,fr),(0,-.84,.06),(0,-.68*k,1.30*k)); gear.cyl((-.27,s.pv.y,s.pv.z),(.27,s.pv.y,s.pv.z),.020,st); gear.box((0,-.665*k,1.34*k),(.30,.05,.20),fr,None,.018,rot(X,-24)); gear.box((0,-.635*k,1.352*k),(.20,.010,.12),AC(),None,.004,rot(X,-24))
        s.pd=[gear.box((0,0,0),(.15,.36,.035),rb,None,.012) for _ in(0,1)]; s.ra=[gear.rod(.017,fr) for _ in(0,1)]; s.rb=[gear.rod(.017,fr) for _ in(0,1)]; s.lo=[gear.rod(.017,fr) for _ in(0,1)]; s.up=[gear.rod(.017,fr) for _ in(0,1)]; s.han=[gear.rod(.0175,rb) for _ in(0,1)]
    def f(s,F,u): a=2*math.pi*u; c,sn=math.cos(a),math.sin(a); y=.03-.235*c*s.k; z=.27+.075*sn; pt=4-9*c+8*sn; pt=max(-6,pt); R=rot(X,pt); P=V((.115,y,z)); return P,R,c
    def pose(s,F,u):
        out=[]; k=s.k
        for i in(0,1): out.append(s.f(F,u+.5*i))
        L=(F.thigh+F.shin); H=V((0,-.02,.27-.03+F.ankle.z+L*.955+.012*math.cos(4*math.pi*u))); w=5*math.cos(2*math.pi*u); p=dict(pelvis=H,pelvisR=rot(X,3)@rot(Z,w*.5),chestR=rot(X,5)@rot(Z,-w),headR=rot(X,2),knee=V((.03,-1,.2)),clav=(0,3)); q=other(p); s.P=[]; s.R=[]; s.G=[]
        for e,(P,R,c),m in((p,out[0],1),(q,out[1],-1)):
            A=P+R@(F.ankle-V((F.ankle.x,F.ankle.y-.045,-.018))); e.update(ankle=A,footR=R,toeR=R); fit(F,e); b=math.radians(-19*c+4); g=s.pv+V((0,math.sin(-b)*-.36*k*-1,math.cos(b)*.36*k)); g=V((.24,s.pv.y+math.sin(b)*.36*k+.06*k,s.pv.z+math.cos(b)*.36*k)); ax=(g-s.pv).normalized(); e.update(grip=g,hl=-ax,elbow=V((.55,.3,-1)),r=.0175,curl=FLAT,hd=-Y); s.P.append(V((m*P.x,P.y,P.z))); s.R.append(R); s.G.append(V((m*g.x,g.y,g.z)))
        z=min(p['pelvis'].z,q['pelvis'].z); p['pelvis'].z=z; q['pelvis'].z=z
        for e in(p,q):
            for _ in range(5): F.solve(e); v=(F.wrp-F.elp).normalized(); l=e['hl']; e['hd']=(v-l*v.dot(l)).normalized()
        return s.both(F,p,q)
    def gearpose(s,F,t):
        for i,k in((0,1),(1,-1)):
            P,R=s.P[i],s.R[i]; s.pd[i].matrix_world=Matrix.Translation(P-Z*.005)@R.to_4x4(); a=2*math.pi*(t+.5*i); W=V((k*.10,.62-.17*math.cos(a),.36+.17*math.sin(a))); pv=V((k*s.pv.x,s.pv.y,s.pv.z)); g=s.G[i]; ax=(g-pv).normalized(); lo=pv-ax*.70*s.k; gear.stretch(s.ra[i],P-Z*.03,W); gear.stretch(s.rb[i],P-Z*.03,lo); gear.stretch(s.lo[i],pv,lo); gear.stretch(s.up[i],pv,g-ax*.08); gear.stretch(s.han[i],g-ax*.08,g+ax*.09)
class RowErg(Two):
    """legs, trunk, arms; then back in the opposite order"""
    prim=['quads']; sec=['mid_back','lats','hamstrings','glutes','biceps']; cam=CAM(74,9,.62,5.9,-.30); lift='cycle'; n=72
    K=keys([(0,dict(k=0,l=26,a=0)),(.04,dict(k=0,l=26,a=0)),(.26,dict(k=.86,l=8,a=.05)),(.36,dict(k=1,l=-14,a=.62)),(.43,dict(k=1,l=-19,a=1)),(.48,dict(k=1,l=-19,a=1)),(.60,dict(k=1,l=4,a=.12)),(.68,dict(k=.86,l=22,a=0)),(.94,dict(k=.04,l=27,a=0)),(1,dict(k=0,l=26,a=0))],False)
    def glow(s,u): return .55+.45*clamp(u/.05)*(1-clamp((u-.44)/.08))
    def scene(s,F):
        k=s.k=size(F); fr,rb,st=FR(),RB(),ST(); s.fy=-.62*k; s.fz=.30; s.sz=.36; gear.box((0,.36,.30),(.07,1.75,.05),st,None,.008); gear.box((0,1.16,.15),(.42,.07,.30),fr,None,.02); gear.box((0,-.60,.16),(.09,.10,.32),fr); gear.box((0,-.80,.05),(.50,.60,.07),fr,None,.02); gear.cyl((-.075,-1.12*k,.42),(.075,-1.12*k,.42),.29,rb,None,.03,96); gear.cyl((-.080,-1.12*k,.42),(.080,-1.12*k,.42),.12,AC(),None,.004,64); gear.box((0,-1.12*k,.15),(.12,.24,.22),fr); s.pl=V((0,-.86*k,.66)); gear.stretch(gear.rod(.026,fr),(0,-.98*k,.50),(0,-1.02*k,1.0)); gear.box((0,-1.0*k,1.03),(.24,.045,.17),fr,None,.016,rot(X,-20)); gear.box((0,-.974*k,1.036),(.17,.010,.11),AC(),None,.004,rot(X,-20)); gear.stretch(gear.rod(.02,fr),(0,-1.0*k,.66),s.pl)
        s.fR=rot(X,-42); [gear.box(V((e*.12,s.fy,s.fz))+s.fR@V((0,-.055,-.016-F.ankle.z)),(.115,.30,.022),rb,None,.006,s.fR) for e in(1,-1)]; [gear.box((e*.12,s.fy-.11,.12),(.05,.06,.18),fr) for e in(1,-1)]; s.st=gear.box((0,0,0),(.26,.24,.05),PD(),None,.022); s.ro=gear.rod(.006,rb); s.bar=gear.rod(.0145,rb)
    def pose(s,F,u):
        kk,l,a=s.K('k',u),s.K('l',u),s.K('a',u); A=V((.12,s.fy,s.fz)); z=s.sz+.095; at=lambda K:math.sqrt(max(.01,F.thigh**2+F.shin**2-2*F.thigh*F.shin*math.cos(math.radians(K))-(z-A.z)**2)); y=s.fy+lerp(at(56),at(168),kk); s.y=y; heel=lerp(20,0,clamp(kk*2.2)); fR=s.fR@rot(X,heel); B=A+s.fR@(F.ball-F.ankle); an=B+fR@(F.ankle-F.ball)
        p=dict(pelvis=V((0,y,z)),pelvisR=rot(X,l*.75),chestR=rot(X,l),headR=rot(X,l*.25),ankle=an,footR=fR,toeR=s.fR,knee=V((.06,-.2,1)),clav=(0,lerp(11,-9,a))); S=shoulder(F,p); L=reach(F)*.985; g0=V((.20,0,0)); g0.z=S.z-.24*L-.0; g0.y=S.y-math.sqrt(L*L-(S.x-.20)**2-(S.z-g0.z)**2); c=F.chest@V((0,F.belly-.030,F.sh.z-.20)); g=g0.lerp(V((.20,c.y,c.z)),a); s.gc=V((0,g.y,g.z)); bar(F,p,g,X,V((.55,.75,-.75)),0,-Y); q=other(p); q['grip']=p['grip'].copy(); return s.both(F,p,q)
    def gearpose(s,F,t): s.st.location=(0,s.y+.01,s.sz-.028); gear.stretch(s.bar,s.gc-X*.26,s.gc+X*.26); gear.stretch(s.ro,s.gc,s.pl)
class Stepper(Two):
    """two pedals go down in turn, the body stays level"""
    prim=['quads']; sec=['glutes','calves','hamstrings']; cam=CAM(66,8,1.04,5.8,-.18); lift='cycle'; reps=2; amp=.115; mid=.30
    def glow(s,u): return .9
    def scene(s,F):
        k=s.k=size(F); fr,rb,st=FR(),RB(),ST(); gear.box((0,-.10,.05),(.52,1.20,.09),fr,None,.025); gear.box((0,-.56,.42),(.40,.22,.72),fr,None,.04); s.pv=V((0,-.46,.34)); gear.stretch(gear.rod(.036,fr),(0,-.56,.70),(0,-.60*k,1.38*k)); gear.box((0,-.585*k,1.43*k),(.34,.06,.22),fr,None,.02,rot(X,-24)); gear.box((0,-.550*k,1.444*k),(.23,.010,.13),AC(),None,.004,rot(X,-24)); s.hz=1.13*k; s.hy=-.27*k; [(gear.stretch(gear.rod(.0175,rb),(e*.30,-.58*k,s.hz+.03),(e*.30,.02,s.hz-.02)),gear.stretch(gear.rod(.020,fr),(e*.30,-.56*k,s.hz+.03),(e*.10,-.60*k,s.hz+.03)),gear.stretch(gear.rod(.018,fr),(e*.30,.0,s.hz-.02),(e*.24,.34,.08))) for e in(1,-1)]; s.pd=[gear.box((0,0,0),(.17,.34,.040),rb,None,.012) for _ in(0,1)]; s.lv=[gear.rod(.022,fr) for _ in(0,1)]
    def pose(s,F,u):
        c=math.sin(2*math.pi*u); L=(F.thigh+F.shin); H=V((lerp(-.012,.012,(c+1)/2)*-1,.03,s.mid-s.amp+.02+F.ankle.z+L*.975+.010*math.cos(4*math.pi*u))); p=dict(pelvis=H,pelvisR=rot(X,8)@rot(Y,1.5*c),chestR=rot(X,13),headR=rot(X,4),knee=V((.03,-1,.3)),clav=(2,3)); q=other(p); s.z=[]
        for e,k in((p,c),(q,-c)): z=s.mid+s.amp*k; s.z.append(z); hl=12*clamp(k); f=rot(X,hl); B=V((.12,.0+F.ball.y-F.ankle.y,z+.02+F.ball.z)); e.update(ankle=B+f@(F.ankle-F.ball),footR=f,toeR=Matrix.Identity(3)); fit(F,e); e.update(grip=V((.30,s.hy,s.hz+.0)),hl=nrm(0,-1,.05),elbow=V((.5,1,-.2)),r=.0175,curl=FLAT,hd=nrm(0,-.4,-.9))
        z=min(p['pelvis'].z,q['pelvis'].z); p['pelvis'].z=q['pelvis'].z=z
        for e in(p,q):
            for _ in range(4): F.solve(e); v=(F.wrp-F.elp).normalized(); l=e['hl']; e['hd']=(v-l*v.dot(l)).normalized()
        return s.both(F,p,q)
    def gearpose(s,F,t):
        for i,k in((0,1),(1,-1)): c=V((k*.12,-.055,s.z[i])); s.pd[i].location=c; gear.stretch(s.lv[i],V((k*.12,-.46,.34)),c+V((0,-.10,-.012)))
class JumpRope(Bare):
    """small jumps; the rope passes under the feet while they are in the air"""
    prim=['quads']; sec=['calves','hamstrings']; cam=CAM(34,7,.98,5.6); lift='cycle'; reps=4; N=26
    def glow(s,u): return .75+.25*math.cos(2*math.pi*(u-.80))
    def scene(s,F): measure(F); m=gear.mat('Rope',(.62,.10,.07),.5); s.ro=[gear.rod(.0065,m,12) for _ in range(s.N)]; s.han=grips()
    def pose(s,F,u):
        # u=0: the rope is under the feet
        d=min(u,1-u); air=max(0,1-(d/.30)**2); z=.085*air; dip=.5+.5*math.cos(2*math.pi*(u-.5)); L=(F.thigh+F.shin)*.9985; pt=lerp(6,34,air); f=foot(F,.075,F.ankle.y,z,pt,4)
        if z<.004: f['toeR']=rot(Z,4)
        p=dict(pelvis=V((0,F.ankle.y+.0+.02*dip,f['ankle'].z+L*lerp(.992,.955,dip))),pelvisR=rot(X,3),chestR=rot(X,4),headR=rot(X,2),knee=V((.03,-1,0)),clav=(0,0),**f); fit(F,p); a=2*math.pi*u; e=V((0,-.03*math.sin(a),-.03*math.cos(a))); fk(F,p,nrm(.24,.10,-1),nrm(.42,-.62,-.42)+e*3,nrm(-.35,.55,-.8)); D=s.done(F,p); s.a=a; return D
    def move(s,F,t):
        g,d,l,n=hand(F,'L'); out=nrm(.75,-.55,-.1); a,b=g-d*0-l*.05,g+l*.055; tip=b if b.x>a.x else a; gear.stretch(s.han[0],a,b); gear.stretch(s.han[1],mirror(a),mirror(b)); s.tip=tip; R=tip.z-.022; pts=[]
        for i in range(s.N+1):
            k=i/s.N; w=2*k-1; r=R*(1-abs(w)**2.6); x=tip.x*(-math.copysign(1,w))*abs(w)**.8*(1+.55*(1-w*w)*abs(w)); pts.append(V((x,tip.y+(-math.sin(s.a))*r*1.0,tip.z-math.cos(s.a)*r)))
        for o,p,q in zip(s.ro,pts,pts[1:]): gear.stretch(o,p,q)
VAR6={'Two-Arm_Kettlebell_Row':KBRow,'Alternating_Kettlebell_Row':KBRowAlt,'One-Arm_Kettlebell_Row':KBRowOne,'Two-Arm_Kettlebell_Military_Press':KBPress,'Alternating_Kettlebell_Press':KBPressAlt,'Kettlebell_Seated_Press':KBPressSeated,'Kettlebell_Seesaw_Press':KBSeesaw,'Kettlebell_Arnold_Press':KBArnold,'One-Arm_Kettlebell_Military_Press_To_The_Side':KBSidePress,'Alternating_Floor_Press':KBFloorAlt,'One-Arm_Kettlebell_Floor_Press':KBFloorOne,'Front_Squats_With_Two_Kettlebells':KBFrontSquat,'Kettlebell_Thruster':KBThruster,'One-Arm_Overhead_Kettlebell_Squats':KBOverSquat,'Kettlebell_One-Legged_Deadlift':KBOneLeg,'Kettlebell_Sumo_High_Pull':KBSumoPull,'Kettlebell_Windmill':KBWindmill,
'Shoulder_Press_-_With_Bands':BandPress,'Lateral_Raise_-_With_Bands':BandLateral,'Upright_Row_-_With_Bands':BandUpright,'Squats_-_With_Bands':BandSquat,'Calf_Raises_-_With_Bands':BandCalf,'Band_Good_Morning':BandMorning,'Back_Flyes_-_With_Bands':BandBackFly,'Cross_Over_-_With_Bands':BandCross,'Speed_Band_Overhead_Triceps':BandOverTri,'Band_Skull_Crusher':BandSkull,'External_Rotation_with_Band':BandExternal,'Internal_Rotation_with_Band':BandInternal,'Hip_Extension_with_Bands':BandHipExt,'Hip_Flexion_with_Band':BandHipFlex,'Band_Hip_Adductions':BandHipIn,
'Bicycling_Stationary':Bike,'Recumbent_Bike':Recumbent,'Elliptical_Trainer':Elliptical,'Rowing_Stationary':RowErg,'Stairmaster':Stepper,'Rope_Jumping':JumpRope}
VARIATIONS6={'fedb:'+k:v for k,v in VAR6.items()}
