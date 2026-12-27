"""More variations: squats, lunges, deadlifts, calves, glutes and abs."""
from variations2 import *
def traps(s,F,p):
    """a barbell on the upper back"""
    p['clav']=(6,-10); R=p['chestR']; F.solve(dict(p,wrist=V((.3,0,.8)),hd=-Z,hl=X,elbow=Y)); b=F.chest@V((0,F.h('neck01').y+.088,F.sh.z+.052)); fwd=(R@V((0,-.1,1))).normalized(); p.pop('wrist',None)
    p.update(grip=V((F.sh.x+.21,b.y,b.z)),hd=fwd,hl=X,elbow=R@V((.15,.45,-1)),r=.014,curl=FLAT); F.solve(p)
    for _ in range(4): p['hd']=(fwd*.35+(F.wrp-F.elp).normalized()*.65).normalized(); F.solve(p)
    s.barp=b; return p
class BackSquat(SquatBase,BB):
    K=60; leanmax=36; x=.185; toe=20; plate=.225; cam=CAM(33,9,.84,4.6,0)
    def load(s,F,p): shoulder(F,p); return (F.chest@V((0,F.h('neck01').y+.088,F.sh.z+.052))).y
    def pose(s,F,t): p=s.legs(F,t); traps(s,F,p); D=s.done(F,p); s.barp=F.gripp*1; s.barp.x=0; return D
class FullSquat(BackSquat): K=46; leanmax=34; toe=24; x=.20
class NarrowSquat(BackSquat): x=.085; toe=6; K=64; leanmax=38
class WideSquat(BackSquat): x=.33; toe=36; K=68; leanmax=34; prim=['quads','glutes']; sec=['adductors','hamstrings']; cam=CAM(24,9,.84,4.8,0)
class BenchSquat(BackSquat):
    """down to a bench and up again"""
    K=84; leanmax=34; cam=CAM(56,9,.84,4.8,.08)
    def scene(s,F): measure(F); H=s.legs(F,1)['pelvis']; z=H.z-.092; gear.box((0,H.y+.10,z-.035),(.80,.34,.07),PD(),None,.022); [gear.box((k*.32,H.y+.10,(z-.07)/2),(.06,.28,z-.07),FR()) for k in(1,-1)]
def topgrip(F,p,c,d,x=.055):
    """both hands under the upper head of an upright dumbbell at c; d: where the arms point"""
    n=X.cross(d); p.pop('grip',None); p.update(wrist=c+X*x,hd=(d-X*.45).normalized(),hl=-n,elbow=V((.7,0,0))+n*.5,curl=(26,40,26),thumb=REST['thumb']); return p
class Plie(SquatBase,Bare):
    """wide stance, toes out, a dumbbell hanging between the legs"""
    x=.33; toe=44; K=82; leanmax=9; top=174; prim=['quads','glutes']; sec=['adductors','hamstrings']; cam=CAM(20,8,.84,4.6,0)
    def scene(s,F): measure(F); s.db=gear.dumbbell()
    def load(s,F,p): return shoulder(F,p).y*.5+p['pelvis'].y*.5-.03
    def pose(s,F,t):
        p=s.legs(F,t); S=shoulder(F,p); d=nrm(0,-.24,-1); L=F.arm*.985; c=V((0,S.y,S.z))+d*math.sqrt(L*L-(S.x-.055)**2); topgrip(F,p,c,d); s.c=c-Z*.085; return s.done(F,p)
    def move(s,F,t): gear.along(s.db,s.c,Z)
class StiffDB(DBRDL): K0,K1=167,177; z0=.30
class TrapBar(Pull):
    """standing inside the bar, palms facing in"""
    gx=.30; K0=100; cam=CAM(42,11,.78,5.0,-.02); prim=['quads','glutes']; sec=['hamstrings','lower_back','forearms']; x=.13
    def setup(s,F):
        e=s.bar=gear.empty('Trap'); st=ST(); P=[(.30,.24),(.52,0),(.30,-.24),(-.30,-.24),(-.52,0),(-.30,.24)]
        for a,b in zip(P,P[1:]+P[:1]): gear.cyl((a[0],a[1],0),(b[0],b[1],0),.016,st,e)
        for k in(1,-1): gear.cyl((k*.30,-.24,0),(k*.30,.24,0),.0145,st,e); gear.cyl((k*.52,0,0),(k*.86,0,0),.025,st,e); gear.cyl((k*.60,0,0),(k*.655,0,0),.225,RB(),e,.012,96); gear.cyl((k*.657,0,0),(k*.661,0,0),.117,AC(),e); gear.cyl((k*.665,0,0),(k*.71,0,0),.16,RB(),e,.01,96)
    def pose(s,F,t):
        # the lean is what moves evenly; the bar's height follows from it. (Solving the lean from the height snaps upright at the top.)
        measure(F); L=reach(F)*.993; y=F.ankle.y-.055
        drop=lambda S:math.sqrt(max(.01,L*L-(s.gx-S.x)**2-(S.y-y)**2)); at=lambda t,ln,want=None:bent(F,lerp(s.K0,176,t),ln,lambda F,p:shoulder(F,p).y-lerp(.03,.0,t),x=s.x,toe=s.toe,tilt=.92,head=.5,wantz=want)
        if getattr(s,'ln0',None) is None: at(0,0,lambda F,p:(lambda S:S.z-drop(S)-.228)(shoulder(F,p))); s.ln0=F.lean
        p=at(t,lerp(s.ln0,1,t)); S=shoulder(F,p); g=V((s.gx,y,S.z-drop(S))); p.update(grip=g,hl=Y,elbow=V((.35,1,0)),r=.0145,curl=FLAT,hd=(g-S).normalized()); return s.done(F,p)
class BarCalf(StandCalf):
    pads=False; block=.10; cam=CAM(126,6,.98,5.0,0); lo,hi=-14,38
    def scene(s,F): measure(F); StandCalf.scene(s,F); s.bar=gear.barbell(.18)
    def arms(s,F,p): traps(s,F,p)
    def gearpose(s,F,t): s.bar.location=V((0,s.g.y,s.g.z))
class OneLegExt(LegExt):
    """the left leg works, the right one stays down"""
    def scene(s,F): F.only=1; LegExt.scene(s,F)
    def done(s,F,p): return p
    def pose(s,F,t):
        q=dict(LegExt.pose(s,F,0)); p=dict(LegExt.pose(s,F,t)); D=F.solve2(p,q); s.g=F.gripp.copy(); s.ax=(D['wrist.L'].to_3x3()@F.hl).normalized(); s.check=dict(knee=ang(F.hipp,F.kneep,p['ankle']),okn=ang(F.other['hipp'],F.other['kneep'],q['ankle'])); return D
    check={}   # LegExt.pose writes the shin angle here
class TBarRow(Bare):
    """astride a bar that turns on the floor behind; a V handle under it"""
    prim=['mid_back','lats']; sec=['biceps','rear_delts']; cam=CAM(104,12,.76,5.0,.10); lift='first'
    def scene(s,F):
        measure(F); st=ST(); s.P=V((0,1.12,.07)); gear.box((0,1.16,.03),(.34,.26,.06),FR()); gear.cyl((-.06,1.12,.07),(.06,1.12,.07),.035,RB()); s.rd=gear.rod(.0175,st); s.sl=gear.rod(.025,st); s.pl=[gear.rod(.165,RB(),96),gear.rod(.10,AC(),64)]; s.han=grips(); s.w=[gear.rod(.010,st) for _ in(0,1)]
    def pose(s,F,t):
        p=bent(F,146,lerp(54,50,t),lambda F,p:shoulder(F,p).y+.13,x=.19,toe=12,head=.6); p['clav']=(0,lerp(8,-9,t)); S=shoulder(F,p); L=reach(F)*.985; low=V((.058,S.y-.03,S.z-math.sqrt(L*L-(S.x-.058)**2-.03**2))); c=F.chest@V((0,F.belly-.105,F.sh.z-.25)); g=low.lerp(V((.058,c.y,c.z)),t); l=nrm(0,.94,.34); p.update(grip=g,hl=l,elbow=V((.28,.7,1)),curl=FLAT,r=.016,hd=-Z)
        for _ in range(5): F.solve(p); v=(F.wrp-F.elp).normalized(); p['hd']=(v-l*v.dot(l)).normalized()
        s.gr=g; D=s.done(F,p); s.ax=(D['wrist.L'].to_3x3()@F.hl).normalized(); s.g=F.gripp.copy(); return D
    def move(s,F,t):
        m=V((0,s.g.y,s.g.z-.060)); u=(m-s.P).normalized(); e=m+u*.13; gear.stretch(s.rd,s.P,e); gear.stretch(s.sl,e,e+u*.22); gear.stretch(s.pl[0],e+u*.03,e+u*.13); gear.stretch(s.pl[1],e+u*.025,e+u*.135); a,b=s.g-s.ax*.06,s.g+s.ax*.06
        for i,f in((0,lambda v:v),(1,mirror)): gear.stretch(s.han[i],f(a),f(b)); gear.stretch(s.w[i],f(s.g-s.ax*.055),m-u*.0)
class Dumb2(Two):
    """two dumbbells hang at the sides while the legs move on their own"""
    def scene(s,F): s.db=[gear.dumbbell(),gear.dumbbell()]; s.more(F)
    def more(s,F): pass
    def arms(s,F,p): fk(F,p,V((.17,.02,-1)),V((.05,-.04,-1)),Y)
    def finish(s,F,p,q): s.arms(F,p); s.arms(F,q); D=s.both(F,p,q); s.ax=D['wrist.L'].to_3x3()@F.hl; s.pp=F.gripp-s.ax*.014; return D
    def gearpose(s,F,t): gear.along(s.db[0],s.pp,s.ax); gear.along(s.db[1],mirror(s.pp),mirror(s.ax))
class RearLunge(Dumb2):
    """from standing, the right foot steps back"""
    prim=['quads','glutes']; sec=['hamstrings']; cam=CAM(64,8,.84,4.7,.12); lift='up'
    def pose(s,F,t):
        k=size(F); fy=F.ankle.y; e=ease01(t/.72); by=fy+(F.thigh*.90+F.shin*.985)*e; y=lerp(fy-.01,fy+F.thigh*.90,ease01(t)); L=(F.thigh+F.shin)*.9985; lo=F.ankle.z+F.shin*.985+.014; z=lerp(F.ankle.z+L,lo,ease01((t-.12)/.88)); ln=lerp(0,8,t)
        p=dict(pelvis=V((0,y,z)),pelvisR=rot(X,ln*.6),chestR=rot(X,ln),headR=rot(X,ln*.4),knee=V((.03,-1,.15)),clav=(0,0),**foot(F,.10,fy,0,0,3)); fit(F,p); q=other(p,**foot(F,.10,by,.055*math.sin(math.pi*e),lerp(0,56,e),3)); q['knee']=V((0,-1,-.6)); fit(F,q); m=min(p['pelvis'].z,q['pelvis'].z); p['pelvis'].z=q['pelvis'].z=m; return s.finish(F,p,q)
class StepUp(Dumb2):
    """the left foot stays on the box; up until both stand on it"""
    prim=['quads','glutes']; sec=['hamstrings','calves']; cam=CAM(66,9,.98,5.3,-.20); lift='first'; box=.38
    K=keys([(0,dict(y=.03,h=.955,ln=20,f=.10,z=0,p=14)),(.30,dict(y=-.13,h=1.06,ln=22,f=.10,z=.02,p=44)),(.62,dict(y=-.33,h=1.27,ln=13,f=-.08,z=.34,p=52)),(.86,dict(y=-.41,h=1.40,ln=5,f=-.36,z=.44,p=16)),(1,dict(y=-.43,h=1.425,ln=2,f=-.42,z=.38,p=0))],False)
    def more(s,F): k=size(F); h=s.box*k; gear.box((0,F.ankle.y-.42*k-.06,h/2),(.60,.42*k,h),gear.mat('Wood',(.50,.33,.17),.6),None,.008)
    def pose(s,F,t):
        k=size(F); K=lambda n:s.K(n,t); L=(F.thigh+F.shin)*.9985; fy=F.ankle.y; ln=K('ln'); p=dict(pelvis=V((0,fy+K('y')*k,F.ankle.z+K('h')*L)),pelvisR=rot(X,ln*.7),chestR=rot(X,ln),headR=rot(X,ln*.4),knee=V((.05,-1,.2)),clav=(0,0),**foot(F,.10,fy-.42*k,s.box*k,0,5)); fit(F,p); f=foot(F,.10,fy+K('f')*k,K('z')*k,K('p'),5)
        if K('z')<.012: f['toeR']=rot(Z,5)
        q=other(p,**f); q['knee']=V((.03,-1,-.1)); fit(F,q); m=min(p['pelvis'].z,q['pelvis'].z); p['pelvis'].z=q['pelvis'].z=m; return s.finish(F,p,q)
class SideBend(CableOne):
    """a dumbbell in the left hand; the trunk bends towards it and comes up"""
    prim=['obliques']; sec=['abs']; only=0; cam=CAM(12,7,.92,4.4)
    def scene(s,F): F.only=1; s.db=gear.dumbbell()
    def pose(s,F,t):
        w=lerp(27,-9,t); p=stand(F,x=.13); p['pelvisR']=rot(Y,w*.10); p['chestR']=rot(Y,w); p['headR']=rot(Y,w*.75); p['clav']=(-2,0); q=other(p); fk(F,p,V((.15,-.03,-1)),V((.04,-.05,-1)),Y); q['clav']=(0,0); onhip(F,q); D=s.two(F,p,q); return D
    def gearpose(s,F,t): gear.along(s.db,s.g-s.ax*.014,s.ax)
# ================================================= on the mat
class OneLegBridge(Two,Bridge):
    """the left foot pushes, the right leg stays in line with the trunk"""
    prim=['glutes']; sec=['hamstrings']; only=1; cam=CAM(78,9,.36,4.8,-.10); lift='first'
    def scene(s,F): gear.mat_floor(); F.only=1
    def done(s,F,p): return p
    def pose(s,F,t):
        p=dict(Bridge.pose(s,F,t)); a=lerp(24,29,t); q=other(p); h=q['pelvis']+q['pelvisR']@V((F.hip.x,0,0)); u=V((0,-math.cos(math.radians(a)),math.sin(math.radians(a)))); q.update(ankle=h+u*(F.thigh+F.shin)*.995,footR=rot(X,-a+16),toeR=rot(X,-a+16),knee=V((0,.3,1)))
        for n in('wrist','hd','hl','elbow','curl','thumb'): q[n]=p[n]
        return s.both(F,p,q)
class AllFours(Two):
    floor=-.012
    def scene(s,F): gear.mat_floor(); F.only=getattr(s,'only',0); s.more(F)
    def more(s,F): pass
    def base(s,F,ky=.20):
        kz=.062; H=V((0,ky*size(F),kz+F.thigh*.985)); a,b=50,110; hz=F.arm*.985+.036
        for _ in range(18):
            m=(a+b)/2; p=dict(pelvis=H,pelvisR=rot(X,m*.98),chestR=rot(X,m),headR=rot(X,m-14),ankle=V((.11,H.y+F.shin*.99,kz+.012)),footR=rot(X,84),toeR=rot(X,84),knee=V((0,-1,-.5)),clav=(0,2))
            if shoulder(F,p).z>hz: a=m
            else: b=m
        S=shoulder(F,p); p.update(wrist=V((S.x,S.y+.01,.034)),hd=-Y,hl=X,elbow=V((.3,1,0)),curl=(-14,-6,-4),thumb=PALM['thumb']); return p
class GluteKick(AllFours):
    """on hands and knees; the left thigh goes up, the knee stays bent"""
    prim=['glutes']; sec=['hamstrings']; only=1; cam=CAM(80,10,.38,4.6,.05); lift='first'
    def pose(s,F,t):
        p=s.base(F); q=other(p); 
        for n in('wrist',): q[n]=p[n]
        a=math.radians(lerp(6,99,t)); h=p['pelvis']+p['pelvisR']@V((F.hip.x,0,0)); k=h+V((0,math.sin(a),-math.cos(a)))*F.thigh*.985; g=a+math.radians(lerp(84,82,t)); A=k+V((0,math.sin(g),-math.cos(g)))*F.shin*.999; m=(h+A)/2; p.update(ankle=A,footR=rot(X,math.degrees(g)+4),toeR=rot(X,math.degrees(g)+4),knee=(k-m).normalized()); return s.both(F,p,q)
class Roller(Two):
    """kneeling, a wheel rolls out until the body is long"""
    floor=-.012; prim=['abs','obliques']; sec=['lats','front_delts']; cam=CAM(70,10,.36,5.2,-.08); lift='up'
    def scene(s,F): gear.mat_floor(); s.pose(F,0); rb=RB(); s.wh=gear.rod(.095,rb,96); s.w2=gear.rod(.055,AC(),64); s.ax_=gear.rod(.016,rb)
    def pose(s,F,t):
        k=size(F); kz=.062; a=math.radians(lerp(2,50,t)); H=V((0,.42*k-F.thigh*math.sin(a),kz+F.thigh*.985*math.cos(a))); ln=lerp(getattr(s,'l0',62),86,t); p=dict(pelvis=H,pelvisR=rot(X,lerp(40,66,t)),chestR=rot(X,ln),headR=rot(X,lerp(56,68,t)),ankle=V((.10,.42*k+F.shin*.99,kz+.012)),footR=rot(X,84),toeR=rot(X,84),knee=V((0,-1,-.5)),clav=(lerp(0,8,t),lerp(8,4,t)))
        S=shoulder(F,p); L=reach(F)*.985; z=.097
        if t==0 and S.z-z>L*.97 and ln<80: s.l0=ln+2; return s.pose(F,t)   # shorter arms start lower
        g=V((.105,S.y-math.sqrt(max(.0001,L*L-(S.z-z)**2-(S.x-.105)**2)),z)); s.c=V((0,g.y,z)); p.update(grip=g,hl=X,elbow=V((.8,.4,.3)),r=.016,curl=FLAT,hd=(g-S).normalized())
        for _ in range(4): F.solve(p); v=(F.wrp-F.elp).normalized(); p['hd']=V((0,v.y,v.z)).normalized()
        q=other(p); q['grip']=p['grip'].copy(); return s.both(F,p,q)
    def gearpose(s,F,t): c=s.c; gear.stretch(s.wh,c-X*.022,c+X*.022); gear.stretch(s.w2,c-X*.026,c+X*.026); gear.stretch(s.ax_,c-X*.165,c+X*.165)
class LyingMove(Two):
    floor=-.012; lift='cycle'
    def scene(s,F): gear.mat_floor()
    def leg(s,F,p,th,sh):
        """thigh and shin by their angle above the floor, towards the feet"""
        th,sh=math.radians(th),math.radians(sh); H=p['pelvis']+p['pelvisR']@V((F.hip.x,0,0)); k=H+V((0,-math.cos(th),math.sin(th)))*F.thigh*.998; A=k+V((0,-math.cos(sh),math.sin(sh)))*F.shin*.998; f=-math.degrees(sh)-(58 if math.degrees(sh)<60 else 40)+30; m=(H+A)/2; d=k-m; p.update(ankle=A,footR=rot(X,f),toeR=rot(X,f),knee=d.normalized()+V((0,0,.35)) if d.length>.01 else V((0,0,1))); return p
class AirBike(LyingMove):
    """elbow to the opposite knee, the other leg goes long"""
    prim=['abs','obliques']; sec=[]; cam=CAM(62,18,.32,4.9,-.10)
    def glow(s,u): return .70+.30*abs(math.sin(2*math.pi*u))
    def pose(s,F,u):
        c=math.sin(2*math.pi*u); c=c*(1.15-.15*abs(c)); p=supine(F,0,0,.14,.10); p['pelvisR']=rot(X,-92); p['chestR']=rot(X,-61)@rot(Z,-26*c); p['headR']=rot(X,-46)@rot(Z,-12*c); p['clav']=(4,0); q=other(p); a=(1+c)/2
        s.leg(F,q,lerp(20,116,a),lerp(17,6,a)); s.leg(F,p,lerp(116,20,a),lerp(6,17,a)); nape(F,p); nape(F,q); return s.both(F,p,q)
class DeadBug(LyingMove):
    """one arm and the opposite leg reach out, then the other pair"""
    prim=['abs']; sec=[]; cam=CAM(66,14,.40,5.2,.02)
    def glow(s,u): return .62+.38*max(Duo.halves(s,u))
    span=.56
    def pose(s,F,u):
        a,b=Duo.halves(s,u); p=supine(F,0,0,.14,.10); p['clav']=(0,0); q=other(p)
        for e,arm,leg in((p,a,b),(q,b,a)):
            s.leg(F,e,lerp(92,14,leg),lerp(4,12,leg)); r=math.radians(lerp(92,14,arm)); d=V((lerp(.0,.06,arm),math.cos(r),math.sin(r))); f=V((0,math.cos(r-.06),math.sin(r-.06))); e['clav']=(8*arm,0); fk(F,e,d,f,V((0,-math.sin(r),math.cos(r)))); e.update(REST)
        return s.both(F,p,q)
class SideBridge(Two):
    """on the left forearm and the side of the foot; the hips lift into line"""
    floor=-.012; prim=['obliques','abs']; sec=['side_delts']; cam=CAM(12,10,.42,4.7,0,.02); lift='first'
    def scene(s,F): gear.box((0,0,-.006),(2.05,.72,.012),gear.mat('Mat',(.10,.16,.30),.8),None,.004)
    def pose(s,F,t):
        bc,bp=lerp(34,17,t),lerp(16,16,t); p=dict(pelvis=V((0,0,.5)),pelvisR=rot(Y,90-bp),chestR=rot(Y,90-bc),headR=rot(Y,90-bc*.8),ankle=V((-.8,0,.1)),footR=rot(Y,80),knee=-Y,hingepos=False,clav=(4,0)); S=shoulder(F,p); T=V((.50*size(F),0,.042+F.ua*.999)); p['pelvis']=p['pelvis']+T-S; F.solve(dict(p,wrist=T-Z*.4,hd=-Z,hl=X,elbow=Y)); L=(F.thigh+F.shin)*.997
        def leg(e,h,z,y): r=math.sqrt(L*L-(h.z-z)**2-(h.y-y)**2); A=V((h.x-r,y,z)); b=math.degrees(math.asin((h.z-z)/L)); return A,rot(Y,90-b)
        h=F.hipp; A,R=leg(p,h,.052,0); p.update(ankle=A,footR=R,toeR=R); h2=p['pelvis']+p['pelvisR']@V((-F.hip.x,0,0)); A2,R2=leg(p,h2,.052+.088,-.03); q=other(p); q.update(ankle=mirror(A2),footR=_m(R2),toeR=_m(R2)); fk(F,p,-Z,-Y,X); p.update(curl=(66,80,50))
        Q=q['pelvisR']; w=q['pelvis']+Q@V((F.hip.x+.130,.005,.135)); q.update(wrist=w,hd=Q@V((-.55,-.62,-.35)),hl=Q@V((.1,-.45,-.9)),elbow=Q@V((1,.55,0)),curl=(22,24,14),thumb=((.55,-.5,-.5),(.7,-.3,-.55),(.8,-.1,-.4)),clav=(0,0)); return s.both(F,p,q)
def _m(R): M=Matrix.Diagonal((-1,1,1)); return M@R@M
VAR3={'Barbell_Full_Squat':FullSquat,'Narrow_Stance_Squats':NarrowSquat,'Wide_Stance_Barbell_Squat':WideSquat,'Barbell_Squat_To_A_Bench':BenchSquat,'Plie_Dumbbell_Squat':Plie,'Stiff-Legged_Dumbbell_Deadlift':StiffDB,'Trap_Bar_Deadlift':TrapBar,'Standing_Barbell_Calf_Raise':BarCalf,'Single-Leg_Leg_Extension':OneLegExt,'T-Bar_Row_with_Handle':TBarRow,'Dumbbell_Rear_Lunge':RearLunge,'Dumbbell_Step_Ups':StepUp,'Dumbbell_Side_Bend':SideBend,'Single_Leg_Glute_Bridge':OneLegBridge,'Glute_Kickback':GluteKick,'Ab_Roller':Roller,'Air_Bike':AirBike,'Dead_Bug':DeadBug,'Side_Bridge':SideBridge}
VARIATIONS3={'fedb:'+k:v for k,v in VAR3.items()}
