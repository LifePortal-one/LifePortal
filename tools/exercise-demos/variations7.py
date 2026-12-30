"""The fourth hundred, part two: stomach exercises, cables, dumbbells and barbells."""
from variations6 import *
# ================================================= body weight
class HeelTouch(LyingMove):
    """shoulders off the mat, the trunk bends to one side and the other"""
    prim=['abs','obliques']; sec=[]; cam=CAM(24,42,.12,4.6,.02)
    def glow(s,u): return .70+.30*abs(math.sin(2*math.pi*u))
    def pose(s,F,u):
        c=math.sin(2*math.pi*u); p=onfloor(F,.05,64); p['chestR']=rot(X,-70)@rot(Y,17*c); p['headR']=rot(X,-58)@rot(Y,13*c); p['clav']=(-3,3); q=other(p)
        for e in(p,q): fk(F,e,nrm(.20,-1,.02) if 0 else nrm(.20,-1,-.10),nrm(.02,-1,-.06),X); e.update(PALM)
        return s.both(F,p,q)
class LegPullIn(LyingMove):
    """from straight legs just above the mat to the knees over the hips"""
    prim=['abs']; sec=[]; lift='first'; cam=CAM(66,12,.30,4.9,-.12); H0=(5,4); H1=(118,8)
    def base(s,F): p=supine(F,0,0,.12,.10); p['headR']=rot(X,-76); return p
    def arms(s,F,p): p.update(ARMS_DOWN(F,.15))
    def pose(s,F,t):
        p=s.base(F); p['pelvisR']=rot(X,-90-8*ease01((t-.5)*2)); s.leg(F,p,lerp(s.H0[0],s.H1[0],t),lerp(s.H0[1],s.H1[1],t)); s.arms(F,p); q=other(p); q['wrist']=p['wrist'].copy(); return s.both(F,p,q)
class BenchPullIn(BenchLegRaise):
    prim=['abs']; sec=[]; cam=CAM(66,14,.64,5.2,-.10)
    def pose(s,F,t):
        p=supine(F,s.z,0,s.y0,.10); LyingMove.leg(s,F,p,lerp(3,116,t),lerp(2,8,t)); S=shoulder(F,p); L=F.arm*.965; w=V((.185,0,s.z-.005)); w.y=S.y-math.sqrt(L*L-(S.x-w.x)**2-(S.z-w.z)**2); p.update(wrist=w,hd=nrm(-.16,-1,-.10),hl=nrm(-.25,.1,-1),elbow=V((1,.1,.1)),curl=(34,50,36),thumb=REST['thumb']); return s.done(F,p)
class BentHipRaise(LegPullIn):
    """knees stay bent; the feet leave the floor and the knees go over the chest"""
    H0=(52,-50); H1=(122,18)
    def pose(s,F,t):
        p=s.base(F); th=52; H=p['pelvis']; sh=math.degrees(math.asin((F.ankle.z-H.z-F.thigh*.998*math.sin(math.radians(th)))/(F.shin*.998))); p['pelvisR']=rot(X,-90-10*t); s.leg(F,p,lerp(th,s.H1[0],t),lerp(sh,s.H1[1],t)); f=lerp(0,-40,t); p.update(footR=rot(X,f),toeR=rot(X,f)); s.arms(F,p); q=other(p); q['wrist']=p['wrist'].copy(); return s.both(F,p,q)
class TuckCrunch(Crunch):
    """crunch with the thighs upright and the shins level"""
    cam=CAM(66,12,.30,4.6,.02)
    def pose(s,F,t):
        p=supine(F,0,0,.05,.10); p['chestR']=rot(X,-90+34*t); p['pelvisR']=rot(X,-90-4*t); p['headR']=rot(X,-84+42*t); p['clav']=(4,0); LyingMove.leg(s,F,p,lerp(92,100,t),4); nape(F,p); return s.done(F,p)
class BallLegCrunch(Crunch):
    """the lower legs rest on an exercise ball"""
    cam=CAM(66,12,.34,4.9,-.08)
    def scene(s,F):
        Crunch.scene(s,F); k=size(F); s.r=.27*k; p=supine(F,0,0,.12,.10); s.h=p['pelvis'].copy(); y=s.h.y-F.thigh*math.cos(math.radians(80))-F.shin*.60; bpy.ops.mesh.primitive_uv_sphere_add(segments=96,ring_count=64,radius=s.r,location=(0,y,s.r)); o=bpy.context.object; o.data.materials.append(gear.mat('Ball',(.13,.27,.62),.38)); s.kz=2*s.r+.050
        for f in o.data.polygons: f.use_smooth=True
    def pose(s,F,t):
        p=supine(F,0,0,.12,.10); p['chestR']=rot(X,-90+34*t); p['pelvisR']=rot(X,-90-3*t); p['headR']=rot(X,-84+42*t); p['clav']=(4,0); H=p['pelvis']; th=math.degrees(math.asin(min(.98,(s.kz-H.z)/(F.thigh*.998)))); LyingMove.leg(s,F,p,th,-2); nape(F,p); return s.done(F,p)
class ToeTouch(Crunch):
    """legs straight up, the hands reach for the toes"""
    cam=CAM(66,10,.42,4.8,.05)
    def pose(s,F,t):
        p=supine(F,0,0,.05,.10); p['chestR']=rot(X,-90+40*t); p['pelvisR']=rot(X,-90-4*t); p['headR']=rot(X,-84+44*t); p['clav']=(0,lerp(2,12,t)); LyingMove.leg(s,F,p,87,86); a=math.radians(lerp(88,104,t)); d=V((.0,-math.cos(a)*-1 if 0 else math.cos(a),math.sin(a))); fk(F,p,(d+X*.02).normalized(),(d-X*.10).normalized(),V((0,-math.sin(a),math.cos(a)))); p.update(REST); return s.done(F,p)
class Cocoon(Crunch):
    """long on the mat, then knees and chest come together"""
    cam=CAM(66,11,.34,5.4,.06); sec=['quads']
    def pose(s,F,t):
        p=supine(F,0,0,.06,.10); p['pelvisR']=rot(X,-90+12*t); p['chestR']=rot(X,-90+44*t); p['headR']=rot(X,-86+50*t); p['clav']=(lerp(14,0,t),lerp(0,8,t)); LyingMove.leg(s,F,p,lerp(5,104,t),lerp(4,-6,t)); r=math.radians(lerp(5,150,t)); d=V((.0,math.cos(r),math.sin(r))); fk(F,p,(d+X*lerp(.03,.26,t)).normalized(),(d-X*.03).normalized(),V((0,-math.sin(r),math.cos(r)))); p.update(REST); return s.done(F,p)
class SeatTuck(Bare):
    """on the end of a bench, hands behind; the knees come in to the chest"""
    prim=['abs']; sec=['quads']; cam=CAM(66,10,.62,5.0,-.12); lift='first'
    def scene(s,F): measure(F); s.z=.46; gear.box((0,.30,s.z-.035),(.32,.95,.07),PD(),None,.022); [(gear.box((0,y,(s.z-.07)/2),(.07,.07,s.z-.07),FR()),gear.box((0,y,.02),(.42,.07,.04),FR())) for y in(.02,.62)]
    def pose(s,F,t):
        ln=lerp(-34,-25,t); p=dict(pelvis=V((0,.02,s.z+.100)),pelvisR=rot(X,ln*.95),chestR=rot(X,ln),headR=rot(X,ln*.4),clav=(-2,-6)); LyingMove.leg(s,F,p,lerp(5,72,t),lerp(4,-18,t)); S=shoulder(F,p); w=V((.165,.235,s.z+.032)); p.update(wrist=w,hd=nrm(.15,-1,-.15),hl=X,elbow=V((.5,1,.1)),**PALM); return s.done(F,p)
class DeclineTwist(DeclineCrunch):
    """one shoulder comes up towards the opposite knee"""
    prim=['obliques']; sec=['abs']; cam=CAM(62,18,.70,4.8,.0)
    def pose(s,F,t): p=s.body(F); w=-26*t; p['chestR']=rot(X,-110+40*t)@rot(Z,w); p['headR']=rot(X,-103+48*t)@rot(Z,w*.5); p['clav']=(4,0); q=other(p); nape(F,p); nape(F,q); D=F.solve2(p,q); s.check=dict(oarm=1000*F.other['armres']); return D
class JumpSquat(Bare):
    """down, then straight up off the floor"""
    prim=['quads']; sec=['glutes','calves','hamstrings']; cam=CAM(40,7,1.0,5.4); lift='cycle'; n=72
    K=keys([(0,dict(q=0,z=0,p=0,a=14)),(.06,dict(q=0,z=0,p=0)),(.34,dict(q=1,z=0,p=0,a=70)),(.40,dict(q=1,z=0,p=0,a=70)),(.52,dict(q=0,z=.01,p=40,a=4)),(.62,dict(q=0,z=.24,p=46,a=-8)),(.72,dict(q=.03,z=.01,p=38,a=6)),(.82,dict(q=.42,z=0,p=0,a=34)),(1,dict(q=0,z=0,p=0,a=14))],False)
    def glow(s,u): return .58+.42*clamp((u-.36)/.06)*(1-clamp((u-.56)/.08))
    def scene(s,F): measure(F)
    def pose(s,F,u):
        q,z,pt=clamp(s.K('q',u)),max(0,s.K('z',u)),max(0,s.K('p',u)); p=bent(F,lerp(176,84,q),lerp(2,38,q),lambda F,p:shoulder(F,p).y*.6+p['pelvis'].y*.4-.05,x=.16,toe=14,knee_out=4); f=foot(F,.16,F.ankle.y,z,pt,14)
        if z<.015: f['toeR']=rot(Z,14)
        d=f['ankle']-p['ankle']; p['pelvis']=p['pelvis']+V((0,d.y*.5,d.z)); p.update(f); fit(F,p); swingarm(F,p,s.K('a',u),lerp(12,30,q),.12); return s.done(F,p)
class StepKnee(StepUp):
    """at the top the right knee keeps going up; no weights"""
    def scene(s,F): s.more(F)
    def arms(s,F,p): fk(F,p,V((.17,.10,-1)),V((.05,-.45,-1)),Y); p.update(REST)
    def finish(s,F,p,q): s.arms(F,p); s.arms(F,q); return s.both(F,p,q)
    def gearpose(s,F,t): pass
    lift='first'; K=keys([(0,dict(y=.03,h=.955,ln=20,f=.10,z=0,p=14)),(.26,dict(y=-.13,h=1.06,ln=22,f=.10,z=.02,p=44)),(.55,dict(y=-.33,h=1.29,ln=12,f=-.10,z=.38,p=50)),(.78,dict(y=-.42,h=1.41,ln=3,f=-.52,z=.68,p=24)),(1,dict(y=-.43,h=1.425,ln=0,f=-.66,z=.86,p=8))],False)
# ================================================= cables
class CableChestSeat(CableChest):
    """the same press, sitting on an upright bench"""
    cam=CAM(40,9,.86,5.6,-.02)
    def station(s,F): s.sz=SEATZ(F); upright(F,s.sz,-4,.62); return [tower(1.05,s.sz+F.sh.z-F.hip.z+.06,x=k*.62,side=-1,arm=.20,top=1.9) for k in(1,-1)]
    def pose(s,F,t):
        p=seat(F,s.sz,0,-4); p['clav']=(0,lerp(-6,7,t)); fk(F,p,vslerp(nrm(1,.02,-.42),nrm(.10,-1,-.06),t),vslerp(nrm(.05,-1,.02),nrm(-.12,-1,.02),t),nrm(1,0,-.25)); return s.done(F,p)
class CableOverSeat(CableOverPress):
    cam=CAM(32,8,.88,5.8,.10)
    def station(s,F): s.sz=SEATZ(F); upright(F,s.sz,-3,.62); return CableOverPress.station(s,F)
    def pose(s,F,t): p=seat(F,s.sz,0,-3); p['clav']=(lerp(0,12,t),0); fk(F,p,vslerp(nrm(.72,-.42,-.55),nrm(.24,-.05,1),t),vslerp(nrm(.06,0,1),nrm(-.08,0,1),t),X,-6); return s.done(F,p)
class CableBentRaise(CableOne):
    """bent over, the low cable crosses under the body; the arm opens to the side"""
    prim=['rear_delts']; sec=['mid_back','neck_traps']; cam=CAM(38,20,.80,5.2,-.10,-.10)
    def station(s,F): return tower(-.32,.16,x=-1.05,side=-1,arm=.12,top=1.75)
    def pose(s,F,t):
        p=bent(F,152,72,lambda F,p:shoulder(F,p).y+.10,x=.15,head=.8); q=other(p); p['clav']=(0,lerp(6,-6,t)); a=math.radians(lerp(-20,82,t)); b=a-math.radians(12); fk(F,p,V((math.sin(a),-.10,-math.cos(a))),V((math.sin(b),-.16,-math.cos(b))),Y); onthigh(F,q); return s.two(F,p,q)
class CableSkull(Cable,Skull):
    """lying, the bar on a low cable behind the head"""
    ez=False; lift='up'; bw=.24; cam=CAM(62,14,.70,5.8,.42)
    def setup(s,F):
        Cable.setup(s,F); s.pose(F,1); s.T['L0']=None; s.gearpose(F,1)
    def station(s,F): Press.scene(s,F); y=shoulder(F,s.body(F)).y; return tower(y+1.45,.18,side=-1,arm=.24,top=1.75)
class KneelRow(Cable):
    """kneeling, the rope comes from high in front to the chest"""
    att='rope'; prim=['lats']; sec=['biceps','mid_back']; cam=CAM(116,10,.86,5.4,-.30); one=False
    def station(s,F): gear.box((0,.12,.01),(.62,1.0,.02),gear.mat('Mat',(.10,.16,.30),.8),None,.004); return tower(-1.25,1.98,arm=.34)
    def body(s,F,t): kz=.075; ln=lerp(8,-4,t); return dict(pelvis=V((0,0,kz+F.thigh*.995)),pelvisR=rot(X,ln*.6),chestR=rot(X,ln),headR=rot(X,-6),ankle=V((.12,F.shin*.985,.10)),footR=rot(X,72),toeR=rot(X,72),knee=V((.03,-1,-.35)),clav=(lerp(14,-3,t),lerp(8,-8,t)))
    def arm(s,F,p,t): fk(F,p,sag(lerp(136,-18,t),lerp(.02,.16,t)),sag(lerp(136,118,t),lerp(-.06,.0,t)),rot(X,-lerp(136,118,t))@Y)
    def pose(s,F,t): p=s.body(F,t); s.arm(F,p,t); return s.done(F,p)
class KneelRowOne(CableOne):
    prim=['lats']; sec=['biceps','mid_back']; cam=KneelRow.cam
    def station(s,F): gear.box((0,.12,.01),(.62,1.0,.02),gear.mat('Mat',(.10,.16,.30),.8),None,.004); return tower(-1.25,1.98,x=.18,arm=.34)
    def pose(s,F,t): p=KneelRow.body(s,F,t); q=other(p,clav=(0,0)); a=lerp(132,116,t); fk(F,p,sag(lerp(132,-20,t),lerp(.06,.16,t)),sag(a,.0),turn(sag(a),X,-80*t)); onhip(F,q); return s.two(F,p,q)
class LyingCableCurl(Cable):
    """on the back, feet towards the stack"""
    prim=['biceps']; sec=['forearms']; cam=CAM(66,16,.36,5.6,-.45); floor=-.012; bw=.24
    def station(s,F): gear.mat_floor(); s.y=.35; return tower(-1.35,.16,top=1.5)
    def pose(s,F,t):
        p=onfloor(F,s.y,58); p['headR']=rot(X,-78); p['clav']=(0,0); S=shoulder(F,p); e=S+nrm(.14,-1,-.10)*F.ua; e.z=max(e.z,.05); a=math.radians(lerp(6,122,t)); R=F.fa*.985+F.handlen*.84; d=V((0,-math.cos(a),math.sin(a))); g=e+d*R; g.x=F.sh.x+.02; p.update(grip=g,hl=-X,elbow=e-(S+g)/2,curl=FLAT,r=.014,hd=d)
        for _ in range(5): F.solve(p); v=(F.wrp-F.elp).normalized(); p['hd']=V((0,v.y,v.z)).normalized()
        return s.done(F,p)
class Shotgun(CableOne):
    """split stance, the arm pulls the low handle to the hip"""
    prim=['lats']; sec=['biceps','mid_back']; cam=CAM(112,11,.86,5.4,-.30)
    def station(s,F): return tower(-1.35,.75,x=.18,arm=.24,top=1.9)
    def pose(s,F,t):
        k=size(F); ln=lerp(24,14,t); L=(F.thigh+F.shin)*.9985; p=dict(pelvis=V((0,F.ankle.y+.02*k,F.ankle.z+L*.93)),pelvisR=rot(X,ln*.7),chestR=rot(X,ln),headR=rot(X,ln*.3),knee=V((.05,-1,.1)),clav=(0,lerp(11,-10,t)),**foot(F,.12,F.ankle.y+.26*k,0,24,6)); p['toeR']=rot(Z,6); q=other(p,**foot(F,.12,F.ankle.y-.30*k,0,0,4)); q['clav']=(0,0); fit(F,p); fit(F,q); z=min(p['pelvis'].z,q['pelvis'].z); p['pelvis'].z=q['pelvis'].z=z
        u=vslerp(nrm(.02,-1,-.42),nrm(.14,.70,-1),t); f=vslerp(nrm(-.02,-1,-.38),nrm(.0,-1,-.16),t); fk(F,p,u,f,vslerp(X,nrm(0,-.1,-1),t)); onhip(F,q); return s.two(F,p,q)
class IronCross(Crossover):
    """straight arms from shoulder height down to the sides"""
    prim=['chest']; sec=['lats','front_delts']; cam=CAM(14,7,1.05,6.8,-.02)
    def pose(s,F,t):
        p=stand(F,x=.13); p['clav']=(lerp(4,-3,t),0); a=math.radians(lerp(98,11,t)); b=a-math.radians(lerp(-3,3,t)); fk(F,p,V((math.sin(a),-.10,-math.cos(a))),V((math.sin(b),-.16,-math.cos(b))),V((.0,1,0)) if 0 else Y); return s.done(F,p)
class InclineCablePress(BenchCableFly):
    """on an incline bench between two low cables, a press"""
    inc=32; prim=['chest']; sec=['front_delts','triceps']; cam=CAM(34,16,.80,7.0,.0)
    def pose(s,F,t): p=s.body(F); u=vslerp(nrm(.14,-.06,1),nrm(.86,-.42,-.24),t); fk(F,p,u,vslerp(nrm(-.12,0,1),nrm(.05,-.02,1),t),X,-6); return s.done(F,p)
# ================================================= dumbbells
class SideThenFront(Arms):
    """one raise in front, one to the sides"""
    prim=['front_delts','side_delts']; sec=['neck_traps']; cam=CAM(34,7,.94,4.6); lift='cycle'
    def glow(s,u): return .55+.45*max(Duo.halves(s,u))
    span=.58
    def pose(s,F,u):
        a,b=Duo.halves(s,u); p=s.body(F); p['clav']=(0,lerp(0,-4,b)); f=lerp(9,90,a); r=math.radians(lerp(9,86,b)); fr=b/(a+b+1e-6); u1=sag(f-2,.10); u2=V((math.sin(r)*.976,-math.sin(r)*.22,-math.cos(r))).normalized(); w=ease01(fr) if a+b>1e-3 else 0; w=w if a<.02 or b<.02 else fr; uu=(u1*(1-w)+u2*w).normalized() if max(a,b)>.001 else u1; l=vslerp(X,Y,ease01(clamp((u-.44)/.10))*(1-ease01(clamp((u-.92)/.08)))); fk(F,p,uu,(uu+V((-.06,-.03,0))).normalized(),l); return s.done(F,p)
class AroundWorld(DBBench):
    """lying, the dumbbells sweep from the hips out and over the head, palms up"""
    prim=['chest']; sec=['front_delts','side_delts']; cam=CAM(38,34,.66,5.4,.14); lift='first'
    def scene(s,F): short(s,F)
    def pose(s,F,t):
        p=s.body(F); p['clav']=(lerp(-2,11,t),0); a=math.radians(lerp(14,150,t)); z=lerp(.02,.06,t); u=V((math.sin(a)+.06,-math.cos(a),z)); b=a+math.radians(lerp(-4,12,t)); f=V((math.sin(b),-math.cos(b),z+.10)); d=f.normalized(); fk(F,p,u,f,Z.cross(d)*-1); return s.done(F,p)
class DeclineDBSkull(DeclineDB):
    prim=['triceps']; sec=['front_delts','chest']; cam=CAM(62,14,.68,4.9,.06); pose=DBSkull.pose
class OneUpright(Solo,DBUpright): prim=['side_delts','neck_traps']; sec=['biceps']; cam=CAM(30,6,.92,4.4)
class InclineFront(InclineCurl):
    """on an incline bench, straight arms from the thighs to above the chest"""
    prim=['front_delts']; sec=[]; cam=CAM(56,9,.80,4.6,.0)
    def pose(s,F,t): p=s.body(F); p['headR']=rot(X,-26); a=lerp(28,118,t); fk(F,p,sag(a-2,.10),sag(a+4,.0),X); return s.done(F,p)
class InclineInner(InclineCurl):
    """the hands turned out on the way up"""
    def pose(s,F,t): p=s.body(F); p['headR']=rot(X,-26); a=math.radians(lerp(8,132,t)); c=math.radians(44); fk(F,p,V((.22,.04,-1)),V((math.sin(a)*math.sin(c)+.05,-math.sin(a)*math.cos(c),-math.cos(a))),rot(Z,44)@-X); return s.done(F,p)
class FlyTwist(InclineFly):
    """the hands turn on the way up until the little fingers face each other"""
    def pose(s,F,t):
        p=s.body(F); a=math.radians(lerp(78,-8,t)); b=a+math.radians(s.el); f=V((math.cos(b),-.12,math.sin(b))); fk(F,p,V((math.cos(a),-.16,math.sin(a))),f,vslerp(nrm(-1,-.25,0),-Y,ease01(t*1.6))); return s.done(F,p)
class SeatInner(InnerCurl): seated=True; cam=CAM(26,7,.72,4.1)
class Partial(LateralRaise):
    """only the first part of a lateral raise"""
    def pose(s,F,t): return LateralRaise.pose(s,F,.40*t)
class SeeSaw(Duo,PalmsInPress):
    def halves(s,u): a=.5-.5*math.cos(2*math.pi*u); a=ease01(a); return a,1-a
    def glow(s,u): return .85
class StandConcentration(Solo,Arms):
    """bent over, the arm hangs free and curls to the shoulder"""
    prim=['biceps']; sec=['forearms']; cam=CAM(46,9,.78,4.4,-.12)
    def pose(s,F,t):
        p=bent(F,150,62,lambda F,p:shoulder(F,p).y+.12,x=.17,toe=14,head=.8); q=dict(p); p['clav']=(0,8); a=lerp(5,126,t); fk(F,p,V((.05,-.06,-1)),V((lerp(.0,-.30,t),-math.sin(math.radians(a)),-math.cos(math.radians(a)))),-X); onthigh(F,q); return s.two(F,p,q)
class Tate(DBBench):
    """elbows out to the sides, the dumbbells come down to the chest"""
    prim=['triceps']; sec=['chest','front_delts']; cam=CAM(40,26,.66,4.5,.10)
    def pose(s,F,t):
        p=s.body(F); u=vslerp(nrm(.30,-.12,1),nrm(.80,-.16,.76),t); f=vslerp(nrm(-.10,0,1),nrm(-.85,-.40,.26),t); fk(F,p,u,f,vslerp(X,nrm(.1,0,1),t)); return s.done(F,p)
class ZottPreacher(PreacherDB):
    prim=['biceps']; sec=['forearms']; lift='cycle'; glow=Zottman.glow
    def pose(s,F,u):
        t=phase(u,'first')[0]; k=ease01((u-.40)/.14)*(1-ease01((u-.86)/.14)); p=seat(F,s.sz,0,8); p['clav']=(2,10); a=lerp(90-s.tilt+8,136,t); f=sag(a,.04); fk(F,p,V((-.02,s.u.y,s.u.z)),f,turn(f,-X,180*k)); return s.done(F,p)
class OneKickback(Solo,Kickback):
    def rest(s,F,p): return onthigh(F,dict(p))
class SeatKickback(SeatedRear):
    def scene(s,F): measure(F); s.sz=.44; gear.box((0,.05,s.sz-.035),(.34,.34,.07),PD(),None,.022); gear.box((0,.05,(s.sz-.07)/2),(.10,.10,s.sz-.07),FR()); gear.box((0,.05,.02),(.40,.40,.04),FR(),None,.01)
    prim=['triceps']; sec=['rear_delts']; cam=CAM(66,10,.62,4.2,-.10)
    def pose(s,F,t): p=s.body(F); u=p['chestR']@V((.18,.16,-1)); a=lerp(2,80,t); r=math.radians(a); fk(F,p,u,V((.02,math.sin(r),-math.cos(r))),rot(X,a)@Y); return s.done(F,p)
class SeatKickOne(Solo,SeatKickback):
    def rest(s,F,p): return onthigh(F,dict(p))
class ProneRaise(SpiderCurl):
    """chest on an incline bench, straight arms rise in front"""
    prim=['front_delts']; sec=['side_delts','neck_traps']; cam=CAM(70,10,.86,4.8,-.22)
    def pose(s,F,t): p=s.body(F); p['clav']=(lerp(0,9,t),6); a=lerp(4,104,t); fk(F,p,sag(a,.08),sag(a+4,.0),X); return s.done(F,p)
class DBWrist(DB):
    """sitting, forearms along the thighs, a dumbbell in each hand"""
    prim=['forearms']; sec=[]; cam=WristCurl.cam; lift='first'; up=True; a0,a1=-46,42; scene=WristCurl.scene; pose=WristCurl.pose
class DBWristDown(DBWrist): up=False; a0,a1=-44,38
class OneSkullPro(Solo,DBBench):
    """palm towards the feet, the dumbbell comes down across the chest"""
    prim=['triceps']; sec=[]; lift='up'; cam=CAM(52,22,.68,4.6,.10); rest=OneBench.rest; pal=1
    def pose(s,F,t):
        p=s.body(F); u=nrm(.10,-.02,1); f=vslerp(nrm(-.06,0,1),nrm(-1,-.05,.10),t); l=f.cross(Y*s.pal); fk(F,p,u,f,l if 0 else vslerp(nrm(1,0,.05)*s.pal,nrm(.1,0,1)*s.pal,t)); q=s.rest(F,dict(s.body(F),clav=(0,0))); return s.two(F,p,q)
class OneSkullSup(OneSkullPro): pal=-1
# ================================================= barbell
class CloseEZCurl(EZCurl):
    def pose(s,F,t):
        p=stand(F); S=shoulder(F,p); e=S+V((.04,-.05,-1)).normalized()*F.ua; a=lerp(s.lo,s.hi,t); r=math.radians(a); R=F.fa*.97+F.handlen*.84; bar(F,p,(.060,e.y-math.sin(r)*R,e.z-math.cos(r)*R),-X,e-S,0,sag(a)); return s.done(F,p)
class CloseEZPress(ClosePress): ez=True; gx=-.065; cam=CAM(56,26,.62,4.7,.10)
class SnatchPull(Pull): gx=.46; K0=92; prim=['hamstrings','glutes']; sec=['lower_back','quads','neck_traps','forearms']; cam=CAM(44,9,.76,5.0,-.04)
class SeatMorning(BB):
    """sitting on a bench with the bar on the back, the trunk goes forward"""
    prim=['lower_back']; sec=['glutes']; cam=CAM(112,11,.72,4.9,-.10); lift='up'; plate=.18
    def scene(s,F): measure(F); s.sz=SEATZ(F); gear.box((0,.06,s.sz-.035),(.80,.32,.07),PD(),None,.022); [gear.box((k*.32,.06,(s.sz-.07)/2),(.06,.26,s.sz-.07),FR()) for k in(1,-1)]
    def pose(s,F,t):
        ln=lerp(4,50,t); p=seat(F,s.sz,0,ln,x=.22,toe=16,out=.22); p['pelvisR']=rot(X,ln*.86); p['headR']=rot(X,ln*.7); traps(s,F,p); D=s.done(F,p); s.barp=F.gripp*1; s.barp.x=0; return D
class FrontBench(FrontSquat): K=84; leanmax=20; cam=CAM(56,9,.88,4.8,.08); scene=BenchSquat.scene; prim=['quads']; sec=['glutes','hamstrings','calves']
class DeclineWide(Decline): gx=.21; prim=['chest']; sec=['triceps','front_delts']
class BarStep(StepUp):
    """step-ups with a barbell on the back"""
    cam=CAM(62,9,1.04,5.6,-.20)
    def more(s,F): StepUp.more(s,F); [setattr(o,'hide_render',True) for d in s.db for o in d.children]; s.bar=gear.barbell(.18); measure(F)
    def finish(s,F,p,q): traps(s,F,p); w=F.gripp.copy(); traps(s,F,q); D=s.both(F,p,q); s.bp=V((0,w.y,w.z)); return D
    def gearpose(s,F,t): s.bar.location=s.bp
class BackWrist(BB):
    """the bar hangs behind the thighs; only the hands curl it up"""
    long=False; plate=.12; prim=['forearms']; sec=[]; cam=CAM(140,8,.88,4.6); lift='first'
    def scene(s,F): measure(F)
    def pose(s,F,t):
        p=stand(F); S=shoulder(F,p); y=F.but+p['pelvis'].y-F.hip.y+.030; d=nrm(.05,.0,-1); L=F.arm*.985; w=V((F.sh.x+.03,y,0)); w.z=S.z-math.sqrt(L*L-(w.x-S.x)**2-(y-S.y)**2); a=math.radians(lerp(-14,52,t)); p.update(wrist=w,hd=V((0,math.sin(a),-math.cos(a))),hl=X,elbow=V((.7,.5,.2)),curl=FLAT,r=.014); return s.done(F,p)
class SmithShrugBack(SmithFrame,ShrugBehind):
    plate=.18; cam=CAM(146,10,1.0,5.8)
    def scene(s,F): measure(F); s.rails(F)
# ================================================= bands
class BandBench(Tube,DBBench):
    """the band runs under the bench"""
    prim=['chest']; sec=['triceps','front_delts']; under=False
    def scene(s,F): DBBench.scene(s,F); y=shoulder(F,s.body(F)).y; z=s.bz(F)-.085; s.A=V((.15,y,z)); gear.cyl(mirror(s.A),s.A,.009,BAND())
    def anchor(s,F): return s.A
class BandBridge(Bridge):
    """a band across the hips, held to the floor on both sides"""
    cam=CAM(66,10,.32,4.9,-.02)
    def scene(s,F): Bridge.scene(s,F); m=BAND(); s.b=[gear.rod(.013,m) for _ in range(5)]; [gear.box((k*.42,-.02,.012),(.10,.22,.045),RB(),None,.010) for k in(1,-1)]
    def move(s,F,t):
        H=F.D['root']; g=.022 if F.sh.z>1.36 else 0; P=[H@(F.hipc+V((x,y-g*.8,.030))) for x,y in((.180+g,-.02),(.125+g,-.115),(0,-.140))]; Q=P+[mirror(P[1]),mirror(P[0])]; A=V((.40,-.02,.035)); L=[A]+Q+[mirror(A)]
        if len(s.b)<6: s.b.append(gear.rod(.013,BAND()))
        for r,a,b in zip(s.b,L,L[1:]): gear.stretch(r,a,b)
VAR7={'Alternate_Heel_Touchers':HeelTouch,'Leg_Pull-In':LegPullIn,'Flat_Bench_Leg_Pull-In':BenchPullIn,'Bent-Knee_Hip_Raise':BentHipRaise,'Tuck_Crunch':TuckCrunch,'Crunch_-_Legs_On_Exercise_Ball':BallLegCrunch,'Toe_Touchers':ToeTouch,'Cocoons':Cocoon,'Seated_Flat_Bench_Leg_Pull-In':SeatTuck,'Decline_Oblique_Crunch':DeclineTwist,'Freehand_Jump_Squat':JumpSquat,'Step-up_with_Knee_Raise':StepKnee,
'Cable_Chest_Press':CableChestSeat,'Seated_Cable_Shoulder_Press':CableOverSeat,'Bent_Over_Low-Pulley_Side_Lateral':CableBentRaise,'Cable_Lying_Triceps_Extension':CableSkull,'Kneeling_High_Pulley_Row':KneelRow,'Kneeling_Single-Arm_High_Pulley_Row':KneelRowOne,'Lying_Cable_Curl':LyingCableCurl,'Shotgun_Row':Shotgun,'Cable_Iron_Cross':IronCross,'Incline_Cable_Chest_Press':InclineCablePress,
'Alternating_Deltoid_Raise':SideThenFront,'Around_The_Worlds':AroundWorld,'Decline_Dumbbell_Triceps_Extension':DeclineDBSkull,'Dumbbell_One-Arm_Upright_Row':OneUpright,'Front_Incline_Dumbbell_Raise':InclineFront,'Incline_Inner_Biceps_Curl':InclineInner,'Incline_Dumbbell_Flyes_-_With_A_Twist':FlyTwist,'Seated_Dumbbell_Inner_Biceps_Curl':SeatInner,'Power_Partials':Partial,'See-Saw_Press_Alternating_Side_Press':SeeSaw,'Standing_Concentration_Curl':StandConcentration,'Tate_Press':Tate,'Zottman_Preacher_Curl':ZottPreacher,'Standing_Bent-Over_One-Arm_Dumbbell_Triceps_Extension':OneKickback,'Seated_Bent-Over_Two-Arm_Dumbbell_Triceps_Extension':SeatKickback,'Seated_Bent-Over_One-Arm_Dumbbell_Triceps_Extension':SeatKickOne,'Straight_Raises_on_Incline_Bench':ProneRaise,'Seated_Dumbbell_Palms-Up_Wrist_Curl':DBWrist,'Seated_Dumbbell_Palms-Down_Wrist_Curl':DBWristDown,'One_Arm_Pronated_Dumbbell_Triceps_Extension':OneSkullPro,'One_Arm_Supinated_Dumbbell_Triceps_Extension':OneSkullSup,
'Close-Grip_EZ_Bar_Curl':CloseEZCurl,'Close-Grip_EZ-Bar_Press':CloseEZPress,'Snatch_Deadlift':SnatchPull,'Seated_Good_Mornings':SeatMorning,'Front_Barbell_Squat_To_A_Bench':FrontBench,'Wide-Grip_Decline_Barbell_Bench_Press':DeclineWide,'Barbell_Step_Ups':BarStep,'Standing_Palms-Up_Barbell_Behind_The_Back_Wrist_Curl':BackWrist,'Smith_Machine_Behind_the_Back_Shrug':SmithShrugBack,
'Bench_Press_-_With_Bands':BandBench,'Hip_Lift_with_Band':BandBridge}
VARIATIONS7={'fedb:'+k:v for k,v in VAR7.items()}
