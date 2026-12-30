"""The third hundred, part two: abs and floor work, treadmill, barbells and single dumbbells."""
from variations4 import *
from moves import TreadmillRun,RussianTwist
from exercises import level
ARMS_DOWN=lambda F,y:dict(wrist=V((F.sh.x+.09,y,.032)),hd=nrm(.10,-1,0),hl=X,elbow=V((1,.1,.2)),**PALM)
# ================================================= body weight
class InclineWide(InclinePush): dx=.19; fl=(1,.35,.25); prim=['chest']; sec=['triceps','front_delts','abs']
class InclineClose(InclinePush): dx=-.075; fl=(.25,1,.3); prim=['triceps']; sec=['chest','front_delts']
class SitUp34(SitUp):
    def pose(s,F,t): return SitUp.pose(s,F,.74*t)
class CrunchOver(Crunch):
    """arms long over the head the whole way"""
    cam=CAM(66,12,.28,5.0,.10)
    def pose(s,F,t):
        p=onfloor(F); p['chestR']=R=rot(X,-90+34*t); p['pelvisR']=rot(X,-90-4*t); p['headR']=rot(X,-86+38*t); p['clav']=(14,0); fk(F,p,R@nrm(.02,-.16,1),R@nrm(-.26,-.12,1),R@Y); p.update(REST); return s.done(F,p)
class CrossCrunch(LyingMove):
    """knees bent; one elbow and the opposite knee meet, then the other pair"""
    prim=['abs','obliques']; sec=[]; cam=CAM(62,18,.32,4.7,-.02); span=.58
    def glow(s,u): return .62+.38*max(Duo.halves(s,u))
    def pose(s,F,u):
        a,b=Duo.halves(s,u); c=a-b; m=a+b; p=supine(F,0,0,.10,.12); p['pelvisR']=rot(X,-90-3*m); p['chestR']=rot(X,-90+32*m)@rot(Z,-24*c); p['headR']=rot(X,-84+40*m)@rot(Z,-10*c); p['clav']=(4,0); q=other(p)
        for e,r in((p,b),(q,a)):
            H=e['pelvis']+e['pelvisR']@V((F.hip.x,0,0)); th=52; sh=math.degrees(math.asin((F.ankle.z-H.z-F.thigh*.998*math.sin(math.radians(th)))/(F.shin*.998))); s.leg(F,e,lerp(th,114,r),lerp(sh,-4,r)); f=lerp(0,-24,r); e.update(footR=rot(X,f),toeR=rot(X,f))
        nape(F,p); nape(F,q); return s.both(F,p,q)
class ScissorKick(LyingMove):
    """straight legs just above the floor, one up as the other comes down"""
    prim=['abs']; sec=['quads']; cam=CAM(66,13,.30,4.9,-.10); reps=2
    def pose(s,F,u):
        c=math.sin(2*math.pi*u); p=supine(F,0,0,.12,.10); p['headR']=rot(X,-74); p.update(ARMS_DOWN(F,.15)); q=other(p); q['wrist']=p['wrist'].copy()
        for e,k in((p,1),(q,-1)): a=26+17*c*k; s.leg(F,e,a,a-1)
        return s.both(F,p,q)
class Jackknife(Crunch):
    """legs and trunk come up together, the hands reach for the feet"""
    cam=CAM(66,10,.42,5.5,.05); sec=['quads','obliques']
    def pose(s,F,t):
        p=supine(F,0,0,.06,.10); p['pelvisR']=rot(X,-90+34*t); p['chestR']=rot(X,-90+64*t); p['headR']=rot(X,-86+66*t); p['clav']=(lerp(14,0,t),lerp(0,8,t)); LyingMove.leg(s,F,p,lerp(4,54,t),lerp(3,53,t)); r=math.radians(lerp(5,166,t)); d=V((.0,math.cos(r),math.sin(r))); fk(F,p,(d+X*.03).normalized(),(d-X*.05).normalized(),V((0,-math.sin(r),math.cos(r)))); p.update(REST); return s.done(F,p)
class DeclineCrunch(Crunch):
    floor=0; cam=CAM(112,16,.66,4.8,.0); y0=-.30; bz=Decline.bz
    def body(s,F): return Decline.legs(s,F,supine(F,s.bz(F),-20,s.y0))
    def scene(s,F): measure(F); s.body(F); b,R,n,d=F.pad; gear.bench(b,R,n); hook(s,F)
    def pose(s,F,t): p=s.body(F); p['chestR']=rot(X,-110+38*t); p['headR']=rot(X,-103+46*t); p['clav']=(4,0); nape(F,p); return s.done(F,p)
class Superman(Crunch):
    """face down; arms, chest and thighs leave the floor"""
    prim=['lower_back']; sec=['glutes','hamstrings']; cam=CAM(66,12,.22,5.5,-.12)
    def pose(s,F,t):
        a=math.radians(lerp(0,15,t)); H=V((0,.18,F.hip.y-F.belly+.006)); p=dict(pelvis=H,pelvisR=rot(X,lerp(90,86,t)),chestR=rot(X,lerp(89,67,t)),headR=rot(X,lerp(84,52,t)),clav=(14,0),knee=-Z); h=H+p['pelvisR']@V((F.hip.x,0,0)); A=h+V((.02,math.cos(a),math.sin(a)))*(F.thigh+F.shin)*.995; A.z=max(A.z,.075); f=rot(X,150-math.degrees(a)); p.update(ankle=A,footR=f,toeR=f)
        S=shoulder(F,p); b=math.radians(lerp(-4,20,t)); d=V((.10,-math.cos(b),math.sin(b))); fk(F,p,d,V((.0,d.y,d.z)),X); p.update(PALM); return s.done(F,p)
class Climber(Two):
    """from a high plank, the knees run to the chest in turn"""
    floor=-.012; prim=['quads']; sec=['abs','front_delts','chest','hamstrings']; cam=CAM(62,12,.32,4.9,.02); lift='cycle'; reps=2
    def scene(s,F): gear.mat_floor(); s.p0=None
    def pose(s,F,u):
        if s.p0 is None: x=PushUp.arm(s,F); z=.034+(F.ua+F.fa)*.92; p,b=level(F,z,.84,66,x); x['wrist'].y=F.shp.y+.03; s.p0=dict(level(F,z,.84,66,x)[0])
        c=math.sin(2*math.pi*u); p=dict(s.p0); p['pelvis']=p['pelvis']+Z*.012; q=other(p); q['wrist']=p['wrist'].copy(); A0=p['ankle']; H=p['pelvis']; k=size(F)
        for e,a in((p,ease01(max(0,c))),(q,ease01(max(0,-c)))):
            g=a*66; A=A0.lerp(V((.10,H.y-.05*k,.20*k)),a)+Z*.05*math.sin(math.pi*a); fR=rot(X,66+8*a); e.update(ankle=A,footR=fR,toeR=rot(X,(66+8*a)*min(1,a*4)),knee=V((.12,-1,-.25)).lerp(p['pelvisR']@-Y,1-min(1,a*5)))
        return s.both(F,p,q)
class OneLegRDL(Two):
    """on the left foot; trunk and right leg tip over as one line"""
    prim=['hamstrings']; sec=['glutes','lower_back']; cam=CAM(76,8,.86,5.2,.06); lift='up'
    def scene(s,F): F.only=1
    def pose(s,F,t):
        k=size(F); ln=lerp(1,78,t); K=math.radians(lerp(174,160,t)); d=math.sqrt(F.thigh**2+F.shin**2-2*F.thigh*F.shin*math.cos(K)); A=foot(F,.055,F.ankle.y,0,0,4); y=A['ankle'].y+lerp(-.01,.13*k,t); dx=F.hip.x-.055; z=A['ankle'].z+math.sqrt(d*d-dx*dx-(y-A['ankle'].y)**2); R=rot(X,ln*.95)
        p=dict(pelvis=V((0,y,z)),pelvisR=R,chestR=rot(X,ln),headR=rot(X,ln*.72),knee=V((.04,-1,.1)),clav=(0,2),**A); a=lerp(0,80,t); q=other(p); h=V((F.hip.x,y,z)); f=rot(X,lerp(0,a+12,ease01(t*2))); B=h+V((0,math.sin(math.radians(a)),-math.cos(math.radians(a))))*(F.thigh+F.shin)*.994; B.z=max(B.z,F.ankle.z+.04*ease01(t*6)); q.update(ankle=B,footR=f,toeR=f,knee=rot(X,a)@-Y)
        for e in(p,q): fk(F,e,V((.16,-.02,-1)),V((.04,-.10,-1)),Y); e.update(REST)
        return s.both(F,p,q)
class HalfSquatCalf(Bare):
    """knees stay bent, only the heels move"""
    prim=['calves']; sec=['quads']; cam=CAM(104,7,.80,4.5,-.02); lift='first'
    def scene(s,F): measure(F)
    def pose(s,F,t):
        p=bent(F,122,26,lambda F,p:shoulder(F,p).y*.6+p['pelvis'].y*.4-.06,x=.13,toe=6); f=foot(F,.13,F.ankle.y,0,lerp(0,38,t),6); d=f['ankle']-p['ankle']; p['pelvis']=p['pelvis']+V((0,d.y*.6,d.z)); p.update(f); fk(F,p,sag(78,.08),sag(84,-.02),rot(X,-80)@Y); p.update(REST); return s.done(F,p)
class HangPike(HangLegRaise): amax=152; curlup=-52; cam=CAM(62,4,1.50,6.0,-.12)
class PlateTwist(RussianTwist):
    hands=(.158,0,(-.10,-.96,.06),(34,52,40)); cam=CAM(36,16,.42,4.2,-.14)
    def scene(s,F): RussianTwist.scene(s,F); s.pl=plate(.145,.040)
    def gearpose(s,F,t): s.pl.matrix_world=Matrix.Translation(s.c)@s.R.to_4x4()
    def both(s,F,p,q): s.c=s.G+s.R@V((0,-.020,0)); return Two.both(s,F,p,q)
class Jog(TreadmillRun):
    speed=1.40; hip=(.965,.016); ln=5; arm=(-6,24,84,10); reps=4
    K=keys([(0,dict(y=-.205,z=0,p=-3)),(.05,dict(y=-.135,z=0,p=0)),(.20,dict(y=.075,z=0,p=8)),(.32,dict(y=.243,z=0,p=42)),(.42,dict(y=.34,z=.11,p=68)),(.56,dict(y=.23,z=.22,p=66)),(.72,dict(y=-.05,z=.17,p=34)),(.88,dict(y=-.285,z=.075,p=2)),(1,dict(y=-.205,z=0,p=-3))],False)
class Walk(TreadmillRun):
    speed=1.0; hip=(.978,.010); low=.05; ln=2; arm=(-2,20,18,8); reps=3; sec=['calves','glutes','hamstrings']
    K=keys([(0,dict(y=-.30,z=.040,p=-14)),(.08,dict(y=-.22,z=0,p=0)),(.30,dict(y=0,z=0,p=0)),(.45,dict(y=.15,z=0,p=12)),(.60,dict(y=.30,z=0,p=42)),(.72,dict(y=.20,z=.085,p=44)),(.84,dict(y=-.10,z=.075,p=8)),(.94,dict(y=-.31,z=.055,p=-13)),(1,dict(y=-.30,z=.040,p=-14))],False)
class BenchLegRaise(LegRaise):
    """on a flat bench, the hands hold its edges"""
    floor=0; cam=CAM(66,14,.66,5.2,-.10); y0=.02
    def scene(s,F): measure(F); s.z=benchz(F); supine(F,s.z,0,s.y0); b,R,n,d=F.pad; gear.bench(b,R,n)
    def pose(s,F,t):
        p=supine(F,s.z,0,s.y0,.10); th=lerp(2,86,t); LyingMove.leg(s,F,p,th,th-1); S=shoulder(F,p); L=F.arm*.965; w=V((.185,0,s.z-.005)); w.y=S.y-math.sqrt(L*L-(S.x-w.x)**2-(S.z-w.z)**2); p.update(wrist=w,hd=nrm(-.16,-1,-.10),hl=nrm(-.25,.1,-1),elbow=V((1,.1,.1)),curl=(34,50,36),thumb=REST['thumb']); return s.done(F,p)
# ================================================= barbell
class BarBridge(Bridge):
    sec=['hamstrings','calves']; cam=CAM(64,11,.32,4.9,-.02)
    def scene(s,F): Bridge.scene(s,F); s.bar=gear.barbell(.205); gear.cyl((-.17,0,0),(.17,0,0),.042,RB(),s.bar,.006)
    def done(s,F,p):
        b=p['pelvis']+p['pelvisR']@V((0,-.170 if F.sh.z>1.36 else -.158,.028)); s.b=b; bar(F,p,(.30,b.y,b.z),X,V((.9,.3,-.6)),0,nrm(0,-.8,-.5)); return Bare.done(s,F,p)
    def move(s,F,t): s.bar.location=s.b
class FloorPress(Press):
    """on the floor: the bar comes down until the upper arms rest"""
    prim=['triceps']; sec=['chest','front_delts']; cam=CAM(54,20,.34,5.0,.05); floor=-.012; bz=DBFloor.bz; scene=DBFloor.scene; body=DBFloor.body
    def pose(s,F,t):
        p=s.body(F); S=shoulder(F,p); dz=min(.24,(S.z-.05)/F.ua); e=S+V((.58,-.62,-dz)).normalized()*F.ua; gx=e.x; L=reach(F)*.985; top=V((gx,S.y-.03,S.z+math.sqrt(L*L-(gx-S.x)**2-.03**2))); low=V((gx,e.y+.01,e.z+F.fa+F.handlen*.80)); bar(F,p,top.lerp(low,t),X,V((.85,-.75,-.9)),-6); return s.done(F,p)
class RackPull(Pull):
    """from pins at the height of the knees"""
    K0=150; cam=CAM(122,12,.82,5.2,-.02); prim=['lower_back']; sec=['glutes','hamstrings','neck_traps','forearms']
    def scene(s,F):
        measure(F); s.z0=F.ankle.z+F.shin+.045; fr=FR(); y=F.ankle.y-.06
        for k in(1,-1): gear.cyl((k*.50,y-.36,s.z0-.032),(k*.50,y+.36,s.z0-.032),.016,ST()); [gear.box((k*.50,y+e*.36,s.z0/2),(.06,.06,s.z0),fr) for e in(1,-1)]; gear.box((k*.50,y,.03),(.07,.95,.06),fr)
class NeckBack(BB):
    """from behind the neck to over the head"""
    plate=.18; prim=['side_delts','front_delts']; sec=['triceps']; cam=CAM(38,6,1.05,5.0); lift='first'
    def scene(s,F): measure(F)
    def pose(s,F,t):
        p=stand(F,lean=lerp(3,1,t)); p['headR']=rot(X,lerp(14,4,t)); p['clav']=(lerp(3,12,t),lerp(-8,0,t)); S=shoulder(F,p); b=F.chest@V((0,F.h('neck01').y+.110,F.sh.z+.075)); gx=F.sh.x+.21; L=reach(F)*.985; y1=S.y+.02; z1=S.z+math.sqrt(L*L-(gx-S.x)**2-.02**2); y=lerp(b.y,y1,ease01((t-.45)/.55)); bar(F,p,(gx,y,lerp(b.z,z1,t)),X,V((.7,.15,-1)),-6); return s.done(F,p)
class WristCurl(BB):
    """sitting, forearms along the thighs; only the hands move"""
    long=False; plate=.10; prim=['forearms']; sec=[]; cam=CAM(54,11,.58,3.7,-.25); lift='first'; up=True; a0,a1=-46,42
    def scene(s,F): measure(F); s.z=SEATZ(F); gear.box((0,.04,s.z-.035),(.80,.32,.07),PD(),None,.022); [gear.box((k*.32,.04,(s.z-.07)/2),(.06,.26,s.z-.07),FR()) for k in(1,-1)]
    def pose(s,F,t):
        lo,hi=15,80
        for _ in range(16):
            ln=(lo+hi)/2; p=seat(F,s.z,0,ln,x=.15); p.update(pelvisR=rot(X,ln*.72),headR=rot(X,ln*.55),clav=(0,6)); S=shoulder(F,p); K=F.kneep; H=F.hipp; u=(H-K).normalized(); W=K+V((-.012,-.045,.078)); E=W+(u+Z*.02).normalized()*F.fa; 
            if (E-S).length>F.ua*.999: lo=ln
            else: hi=ln
        a=math.radians(lerp(s.a0,s.a1,t)); p.update(wrist=W,hd=V((0,-math.cos(a),math.sin(a))),hl=-X if s.up else X,elbow=E-(S+W)/2,curl=FLAT,r=.014); return s.done(F,p)
class WristCurlDown(WristCurl): up=False; a0,a1=-44,38
class OverheadSquat(SquatBase,BB):
    K=66; leanmax=24; x=.20; toe=22; plate=.18; cam=CAM(36,8,1.06,5.6,0); prim=['quads']; sec=['glutes','hamstrings','front_delts','side_delts','triceps','lower_back','abs']
    def scene(s,F): measure(F)
    def load(s,F,p): return shoulder(F,p).y+.035
    def pose(s,F,t): p=s.legs(F,t); p['clav']=(12,-4); S=shoulder(F,p); gx=F.sh.x+.31; L=reach(F)*.965; y=S.y+lerp(.02,.05,t); bar(F,p,(gx,y,S.z+math.sqrt(L*L-(gx-S.x)**2-(y-S.y)**2)),X,V((.6,.5,-.4)),-8); return s.done(F,p)
class ShrugBehind(BB):
    prim=['neck_traps']; sec=['forearms','mid_back']; cam=CAM(146,10,.95,4.8); lift='first'
    def scene(s,F): measure(F)
    def pose(s,F,t):
        p=stand(F); p['clav']=(lerp(-2,8.5,t),-4); S=shoulder(F,p); y=F.but+p['pelvis'].y-F.hip.y+.050; L=reach(F)*.985; gx=F.sh.x+.05; bar(F,p,(gx,y,S.z-math.sqrt(L*L-(y-S.y)**2-(gx-S.x)**2)),X,V((.7,.5,.2)),0,-Z); return s.done(F,p)
class InclineSkull(Skull): inc=32; cam=CAM(62,12,.78,4.9,.08); sec=['forearms']
# ================================================= dumbbells
class DBBenchSquat(DBSquat):
    K=84; leanmax=30; cam=CAM(56,9,.84,4.8,.08); prim=['quads']; sec=['glutes','hamstrings','lower_back','calves']; scene=BenchSquat.scene
class OnePreacher(PreacherDB):
    """the left arm on the pad, the right hand on the hip"""
    def scene(s,F): F.only=1; Preacher.scene(s,F); [setattr(o,'hide_render',True) for o in s.bar.children]; s.db=gear.dumbbell()
    def done(s,F,p): return p
    def pose(s,F,t): p=dict(PreacherDB.pose(s,F,t)); q=onhip(F,dict(p,clav=(0,6))); D=F.solve2(p,q); s.g=F.gripp.copy(); s.ax=(D['wrist.L'].to_3x3()@F.hl).normalized(); s.check=dict(elbow_deg=ang(F.shp,F.elp,F.wrp)); return D
    def gearpose(s,F,t): gear.along(s.db,s.g-s.ax*.014,s.ax)
class OnePalmPress(Solo,PalmsInPress): pass
class OneFly(Solo,Fly): cam=OneBench.cam; rest=OneBench.rest; lift='up'; sec=['front_delts']
class InnerCurl(Arms):
    """the forearms open to the sides on the way up"""
    prim=['biceps']; sec=['forearms']; cam=CAM(24,6,.92,4.4)
    def pose(s,F,t): p=s.body(F); a=math.radians(lerp(12,132,t)); c=math.radians(48); fk(F,p,V((.12,.02,-1)),V((math.sin(a)*math.sin(c),-math.sin(a)*math.cos(c),-math.cos(a))),rot(Z,48)@-X); return s.done(F,p)
VAR5={'Incline_Push-Up_Wide':InclineWide,'Incline_Push-Up_Close-Grip':InclineClose,'3_4_Sit-Up':SitUp34,'Crunch_-_Hands_Overhead':CrunchOver,'Cross-Body_Crunch':CrossCrunch,'Scissor_Kick':ScissorKick,'Jackknife_Sit-Up':Jackknife,'Decline_Crunch':DeclineCrunch,'Superman':Superman,'Mountain_Climbers':Climber,'Hanging_Pike':HangPike,'Plate_Twist':PlateTwist,'Jogging_Treadmill':Jog,'Walking_Treadmill':Walk,'Flat_Bench_Lying_Leg_Raise':BenchLegRaise,
'Barbell_Glute_Bridge':BarBridge,'Floor_Press':FloorPress,'Rack_Pulls':RackPull,'Standing_Barbell_Press_Behind_Neck':NeckBack,'Seated_Palm-Up_Barbell_Wrist_Curl':WristCurl,'Seated_Palms-Down_Barbell_Wrist_Curl':WristCurlDown,'Overhead_Squat':OverheadSquat,'Barbell_Shrug_Behind_The_Back':ShrugBehind,'Incline_Barbell_Triceps_Extension':InclineSkull,
'Dumbbell_Squat_To_A_Bench':DBBenchSquat,'One_Arm_Dumbbell_Preacher_Curl':OnePreacher,'Standing_Palm-In_One-Arm_Dumbbell_Press':OnePalmPress,'One-Arm_Flat_Bench_Dumbbell_Flye':OneFly,'Standing_Inner-Biceps_Curl':InnerCurl}
VARIATIONS5={**{'fedb:'+k:v for k,v in VAR5.items()},'lp:Single_Leg_Romanian_Deadlift':OneLegRDL,'lp:Half_Squat_Calf_Raise':HalfSquatCalf}
