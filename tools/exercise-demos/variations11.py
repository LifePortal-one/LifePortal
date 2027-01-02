"""The sixth hundred, part two: bars that turn on the floor, odd lifts, cables, side-lying work, body weight and jumps."""
from variations10 import *
from variations10 import _M9
def find(f,a,b,n=18):
    """where f crosses 0 between a (f<0) and b (f>0)"""
    for _ in range(n):
        m=(a+b)/2
        if f(m)<0: a=m
        else: b=m
    return (a+b)/2
def frame(x,z): x=x.normalized(); z=(z-x*z.dot(x)).normalized(); return Matrix((x,z.cross(x),z)).transposed()
def soleof(up,fwd):
    """a foot by where its ankle points up and its toes point to"""
    z=up.normalized(); y=-(fwd-z*fwd.dot(z)).normalized(); return Matrix((y.cross(z),y,z)).transposed()
# ================================================= a bar that turns on the floor
class Mine(Two):
    """one end of the bar stays at P, the hands hold the other end"""
    near=True; lng=2.2
    def scene(s,F): st=ST(); s.P=s.at(F); gear.box((s.P.x,s.P.y,.03),(.30,.26,.06),FR()); s.rd=gear.rod(.0175,st); s.sl=gear.rod(.025,st); s.pl=[gear.rod(.165,RB(),96),gear.rod(.10,AC(),64)]; s.more(F)
    def more(s,F): pass
    def gearpose(s,F,t):
        m=s.m; u=(m-s.P).normalized(); e=m+u*.07 if s.near else m+u*.36; c=m-u*.16 if s.near else m+u*.12; gear.stretch(s.rd,s.P,c); gear.stretch(s.sl,c,e); gear.stretch(s.pl[0],c-u*.05,c+u*.05); gear.stretch(s.pl[1],c-u*.055,c+u*.055)
    def on(s,x,z): d=z-s.P.z; return V((x,s.P.y+math.sqrt(s.lng**2-d*d-(x-s.P.x)**2),z))
class LandRow1(Mine):
    """astride or beside the bar: the left arm rows, the right hand leans on the thigh"""
    near=False; prim=['mid_back']; sec=['lats','biceps','neck_traps','lower_back']; cam=CAM(112,12,.78,5.0,.10); lift='first'; only=1
    def at(s,F): return V((.22,1.15,.06))
    def more(s,F): F.only=1
    def pose(s,F,t):
        p=bent(F,148,58,lambda F,p:shoulder(F,p).y+.13,x=.17,toe=12,head=.6); q=other(p,clav=(0,4)); p['clav']=(0,lerp(9,-9,t)); w=-7*t; p['chestR']=rot(Z,w)@p['chestR']; q['chestR']=_M9@p['chestR']@_M9; S=shoulder(F,p); L=reach(F)*.985; low=V((.22,S.y-.04,S.z-math.sqrt(L*L-(S.x-.22)**2-.04**2))); c=F.chest@V((.20,F.belly-.03,F.sh.z-.30)); g=low.lerp(V((.22,c.y,c.z)),t); s.m=g; u=(g-s.P).normalized(); bar(F,p,g,-u,V((.35,.8,.9))); onthigh(F,q); return s.both(F,p,q)
def onbar(F,p,g,l,pole,r=.022): bar(F,p,g,l,V(pole),r=r); return p
class Land180(Mine):
    """the end of the bar goes in a wide arc from hip to hip"""
    prim=['abs','obliques']; sec=['front_delts','side_delts','glutes','lower_back']; cam=CAM(18,9,.98,5.6); lift='cycle'; lng=2.05
    def glow(s,u): return .62+.38*abs(math.sin(2*math.pi*u))
    def at(s,F): k=size(F); return V((0,-.45*k-1.58,.06))
    def pose(s,F,t):
        k=size(F); v=math.sin(2*math.pi*t); e=s.on(.34*k*v,(1.30-.36*v*v)*k); s.m=e; w=44*v; p=bent(F,162,5,lambda F,p:shoulder(F,p).y-.03,x=.21,toe=16); p.update(chestR=rot(Z,w)@p['chestR'],pelvisR=rot(Z,w*.45)@p['pelvisR'],headR=rot(Z,w*.9)@p['headR'],clav=(4,8)); q=other(p); u=(e-s.P).normalized()
        onbar(F,p,e+u*.02,-u,(1,.2,-.6)); onbar(F,q,mirror(e-u*.075),mirror(-u),(1,.2,-.6)); return s.both(F,p,q)
class LandJam(Mine):
    """from a shallow squat the legs and arms drive the end of the bar up and forward"""
    prim=['front_delts','side_delts']; sec=['triceps','chest','quads','hamstrings','calves','abs']; cam=CAM(58,8,1.0,5.5,-.20); lift='first'; one=False; x=.19
    def at(s,F): k=size(F); return V((.13 if s.one else 0,-.30*k-math.sqrt(s.lng**2-(1.14*k)**2),.06))
    def more(s,F): F.only=1 if s.one else 0
    def pose(s,F,t):
        K=lerp(112,174,ease01(t*1.35)); ln=lerp(16,13,t); p=bent(F,K,ln,lambda F,p:shoulder(F,p).y-.0,x=s.x,toe=14,head=.1); e=ease01((t-.22)/.78); p['clav']=(lerp(0,9,e),lerp(-2,9,e)); S=shoulder(F,p); x=s.P.x; c=F.chest@V((x,F.front-.11,F.sh.z-.05)); z0=c.z; g0=s.on(x,z0); L=reach(F)*.975
        z1=find(lambda z:(s.on(x,z)-S).length-L,z0,z0+.9); g=s.on(x,lerp(z0,z1,e)); s.m=g; u=(g-s.P).normalized(); q=other(p)
        if s.one: q['clav']=(0,0); onbar(F,p,g,-u,(.5,-.1,-1),.024); onhip(F,q)
        else: [onbar(F,a,g-u*(.085*i),-u,(.6,-.1,-1),.024) for i,a in enumerate((p,q))]
        return s.both(F,p,q)
class LandJam1(LandJam): one=True; sec=['triceps','chest']; x=.16
# ================================================= bars held in other ways
class CarDriver(Two):
    """a plate in front of the chest turns like a wheel"""
    prim=['front_delts','side_delts']; sec=['forearms']; cam=CAM(30,6,1.10,4.5,-.1); lift='cycle'
    def scene(s,F): s.r=.165; s.pl=plate(s.r)
    def glow(s,u): return .68+.32*abs(math.sin(2*math.pi*u))
    def pose(s,F,t):
        w=68*math.sin(2*math.pi*t); p=stand(F); p['clav']=(2,7); S=shoulder(F,p); L=reach(F)*.955; s.c=c=V((0,S.y-math.sqrt(L*L-(s.r-S.x)**2-(.5*s.r)**2)+.015,S.z-.01)); s.R=rot(Y,w); q=other(p)
        for e,k in((p,1),(q,-1)):
            f=(lambda v:v) if k>0 else mirror; d=s.R@X*k; g=f(c+d*s.r); e.update(grip=g,hl=f(s.R@-Z*k if k>0 else s.R@-Z),hd=-Y,elbow=V((1,.1,-.7)),r=.020,curl=(42,70,44)); F.solve(e); v=(F.wrp-F.elp).normalized(); l=e['hl']; e['hd']=(v-l*v.dot(l)).normalized(); F.solve(e)
        return s.both(F,p,q)
    def gearpose(s,F,t): s.pl.matrix_world=Matrix.Translation(s.c)@s.R.to_4x4()
class DecPressSkull(DeclineSkull):
    """a close-grip press, then the forearms bend back over the head"""
    lift='cycle'; prim=['triceps']; sec=['chest','front_delts']; K=keys([(0,dict(a=0,b=0)),(.20,dict(a=1,b=0)),(.25,dict(a=1,b=0)),(.45,dict(a=0,b=0)),(.50,dict(a=0,b=0)),(.70,dict(a=0,b=1)),(.75,dict(a=0,b=1)),(.96,dict(a=0,b=0)),(1,dict(a=0,b=0))],False)
    def glow(s,u): return .62+.38*max(clamp(s.K('a',u)),clamp(s.K('b',u)))
    def pose(s,F,t):
        a,b=clamp(s.K('a',t)),clamp(s.K('b',t))
        if a<=0: return Skull.pose(s,F,b)
        p=s.body(F); S=shoulder(F,p); u=nrm(.10,.10,1); e=S+u*F.ua; r=math.radians(-2); R=F.fa*.985+F.handlen*.84; g0=V((.135,e.y+math.sin(r)*R,e.z+math.cos(r)*R)); c=F.chest@V((0,F.front-.02,F.sh.z-.19)); g=g0.lerp(V((.135,c.y,c.z)),a); m=ease01(a*4); bar(F,p,g,X,u.lerp(V((.45,-1,-.4)),m),-4); return s.done(F,p)
class RaisePull(Press):
    """on a flat bench, straight arms from the thighs to behind the head"""
    long=True; prim=['chest']; sec=['front_delts','lats','triceps']; cam=CAM(95,35,.70,5.3,.15); lift='first'; plate=.13
    def setup(s,F): s.bar=gear.shortbar(.12); s.scene(F)
    def pose(s,F,t): p=s.body(F); p['clav']=(lerp(-2,8,t),2); a=lerp(22,194,t); b=12*math.sin(math.pi*min(1,t*.9)); fk(F,p,rot(X,-90)@sag(a-b*.3,.06),rot(X,-90)@sag(a+b*.3+2,.02),X); return s.done(F,p)
class BenchPull(SpiderCurl):
    """chest on a steep bench, a barbell is pulled up to the pad"""
    prim=['mid_back']; sec=['lats','rear_delts']; cam=CAM(122,14,.86,5.0,-.05); gearpose=BB.gearpose; move=BB.move; done=BB.done; ez=False
    def setup(s,F): measure(F); s.bar=gear.barbell(.18); s.scene(F)
    def pose(s,F,t): p=s.body(F); p['clav']=(0,lerp(9,-8,t)); S=shoulder(F,p); L=reach(F)*.985; x=F.sh.x+.09; low=V((x,S.y-.03,S.z-math.sqrt(L*L-.09**2-.03**2))); c=F.chest@V((0,F.front-.135,F.sh.z-.17)); g=low.lerp(V((x,c.y,c.z)),t); bar(F,p,g,X,V((.9,.7,.5))); return s.done(F,p)
class AntiGravity(BenchPull):
    """face down on the same bench, the bar is pressed away along the line of the back"""
    prim=['front_delts','side_delts']; sec=['mid_back','neck_traps','triceps']; cam=CAM(60,8,.98,5.2,-.15); lift='first'
    def setup(s,F): measure(F); s.bar=gear.shortbar(.11); s.scene(F)
    def pose(s,F,t): p=s.body(F); p['headR']=rot(X,s.tilt*.35); p['clav']=(lerp(2,12,t),0); S=shoulder(F,p); R=s.R; x=F.sh.x+.10; L=reach(F)*.975; a=F.chest@V((x,F.front-.085,F.sh.z+.03)); b=S+R@V((.10,-.02,math.sqrt(L*L-.10**2-.02**2))); m=S+R@V((.10,-.17,.30)); g=(a*(1-t)**2+m*2*t*(1-t)+b*t*t); bar(F,p,g,X,R@V((1,-.35,-.7))); return s.done(F,p)
class WidePullover(Decline):
    """on a decline, wide and nearly straight arms go back over the head"""
    prim=['chest']; sec=['triceps','front_delts','lats']; cam=CAM(95,35,.72,5.5,.20); plate=.15
    def pose(s,F,t): p=s.body(F); p['clav']=(lerp(-2,8,t),3); S=shoulder(F,p); a=math.radians(lerp(98,-14,t)); d=V((0,math.cos(a),math.sin(a))); x=F.sh.x+.24; L=reach(F)*.965; c=S+d*math.sqrt(L*L-.24**2); bar(F,p,(x,c.y,c.z),X,V((.9,0,0))+X.cross(d)*.6,-4); return s.done(F,p)
class Jefferson(Two):
    """astride the bar: one hand in front, one behind"""
    prim=['quads']; sec=['glutes','hamstrings','calves','lower_back','neck_traps']; cam=CAM(52,9,.78,5.2,.0); lift='first'; K0=None; x=.27; f,b=-.24,.30
    def scene(s,F): s.bar=gear.barbell(.19); s.r=.195
    def body(s,F,K,t):
        p=bent(F,K,lerp(24,2,t),lambda F,p:shoulder(F,p).y-.0,x=s.x,toe=32,tilt=.8,head=.3); p['chestR']=rot(Z,14)@p['chestR']; p['clav']=(-4,4); q=other(p,clav=(-4,-6)); k=size(F); L=reach(F)*.985; G=[]
        for e,y in((p,s.f*k),(q,s.b*k)): S=shoulder(F,e); G.append((S,y,S.z-math.sqrt(max(.01,L*L-S.x**2-(S.y-F.ankle.y+.055-y)**2))))
        return p,q,max(G[0][2],G[1][2]),G
    def pose(s,F,t):
        if s.K0 is None: s.K0=find(lambda K:s.body(F,K,0)[2]-s.r,58,120)
        p,q,z,G=s.body(F,lerp(s.K0,176,t),t); y0=F.ankle.y-.055; s.c=V((0,y0,z))
        for e,(S,y,_),l,pole in((p,G[0],-X,(1,.3,0)),(q,G[1],X,(1,.6,0))): bar(F,e,V((0,y0+y,z)),V((0,1,0)) if e is p else V((0,-1,0)),V(pole))
        return s.both(F,p,q)
    def gearpose(s,F,t): s.bar.matrix_world=Matrix.Translation(s.c)@rot(Z,90).to_4x4()
class SideDead(Two):
    """the bar stands beside the left leg; one hand lifts it"""
    prim=['quads']; sec=['glutes','hamstrings','abs','obliques','lower_back','neck_traps','calves']; cam=CAM(38,9,.78,5.2,.0); lift='first'; K0=None; gx=.33; r=.225
    def scene(s,F): s.bar=gear.barbell(s.r); F.only=0
    def body(s,F,K,t):
        p=bent(F,K,lerp(38,2,t),lambda F,p:shoulder(F,p).y-.0,x=.12,toe=10,tilt=.92,head=.45); p['clav']=(-3,2); S=shoulder(F,p); L=reach(F)*.985; return p,S.z-math.sqrt(max(.01,L*L-(s.gx-S.x)**2-.02**2)),S
    def pose(s,F,t):
        if s.K0 is None: s.K0=find(lambda K:s.body(F,K,0)[1]-s.r,58,130)
        p,z,S=s.body(F,lerp(s.K0,176,t),t); q=other(p,clav=(0,0)); s.c=V((s.gx,S.y-.02,z)); bar(F,p,s.c,Y,V((.4,1,0))); fk(F,q,nrm(.42,-.16,-1),nrm(.30,-.34,-1),Y); q.update(REST); return s.both(F,p,q)
    def gearpose(s,F,t): s.bar.matrix_world=Matrix.Translation(s.c)@rot(Z,90).to_4x4()
class OneFloor(Solo,DBFloor):
    """a barbell in one hand, pressed from the floor"""
    lift='up'; prim=['triceps']; sec=['chest','front_delts']; cam=CAM(40,18,.34,5.4,.05); rest=KBFloorOne.rest
    def setup(s,F): s.bar=gear.barbell(.15); s.scene(F); F.only=1
    def gearpose(s,F,t): s.bar.matrix_world=Matrix.Translation(s.p)@frame(s.ax,Z).to_4x4()
class PressSitUp(SitUp):
    """a sit-up with a bar that goes from the chest to over the head"""
    prim=['abs']; sec=['chest','front_delts','side_delts','triceps']; cam=CAM(60,10,.62,5.4,-.02)
    def scene(s,F): SitUp.scene(s,F); s.bar=gear.shortbar(.11)
    def pose(s,F,t):
        p=onfloor(F); p['pelvisR']=rot(X,-90+62*t); p['chestR']=rot(X,-90+84*t); p['headR']=rot(X,-84+84*t); p['clav']=(lerp(-2,10,t),0); S=shoulder(F,p); x=F.sh.x+.11; L=reach(F)*.98; c=F.chest@V((x,F.front-.03,F.sh.z-.09)); d0=c-S; d1=V((.11,-.02,math.sqrt(L*L-.11**2-.02**2))); e=ease01(t); g=S+d0.lerp(d1,e); s.c=V((0,g.y,g.z)); bar(F,p,g,X,p['chestR']@V((.8,-.35,-1)),-6); return s.done(F,p)
    def move(s,F,t): s.bar.location=s.c
class SeatCloseCurl(Arms):
    """sitting, bent forward, the elbows inside the knees"""
    prim=['biceps']; sec=['forearms']; cam=CAM(40,10,.66,4.3,-.16); gearpose=BB.gearpose; done=BB.done; ez=False
    def setup(s,F): measure(F); s.bar=gear.shortbar(.09); s.sz=.44; gear.box((0,.06,s.sz-.035),(.95,.32,.07),PD(),None,.022); [gear.box((k*.36,.06,(s.sz-.07)/2),(.06,.26,s.sz-.07),FR()) for k in(1,-1)]
    def pose(s,F,t):
        H=V((0,.04,s.sz+.095)); d=nrm(.62,-1,0); kn=H+V((F.hip.x,0,0))+d*F.thigh*.97; p=dict(pelvis=H,pelvisR=rot(X,30),chestR=rot(X,46),headR=rot(X,30),ankle=V((kn.x+.02,kn.y,F.ankle.z)),footR=rot(Z,30),toeR=rot(Z,30),knee=V((.6,-1,1)),clav=(-4,10)); a=lerp(16,126,t); fk(F,p,nrm(-.04,-.30,-1),sag(a,-.06),-X); return s.done(F,p)
class SissyPlate(Two):
    """on the toes, knees forward, the body leans back in one line; a plate on the chest"""
    prim=['quads']; sec=['calves','glutes','hamstrings']; cam=CAM(64,8,.84,4.8,-.05); lift='up'
    def scene(s,F): s.pl=plate(.13,.034); post(-.44,-.30,1.45)
    def pose(s,F,t):
        a,b=math.radians(lerp(3,62,t)),math.radians(lerp(2,40,t)); pt=lerp(0,52,ease01(t*1.3)); B=V((.11,F.ball.y,F.ball.z)); fR=rot(Z,6)@rot(X,pt); A=B+fR@(F.ankle-F.ball); kn=A+V((0,-math.sin(a),math.cos(a)))*F.shin*.998; H=kn+V((0,math.sin(b),math.cos(b)))*F.thigh*.998; ln=-math.degrees(b)*.72
        p=dict(pelvis=V((0,H.y,H.z)),pelvisR=rot(X,ln),chestR=rot(X,ln),headR=rot(X,ln*.5),ankle=A,footR=fR,toeR=rot(Z,6),knee=V((.05,-1,.1)),clav=(0,4)); q=p; p=other(q); S=shoulder(F,p); R=p['chestR']; s.M=Matrix.Translation(F.chest@V((.03,F.front-.034,F.sh.z-.17)))@R.to_4x4(); w=F.chest@V((.10,F.front-.075,F.sh.z-.225)); q.update(wrist=w,hd=R@nrm(-.85,-.02,.50),hl=R@nrm(-.50,0,-.86),elbow=R@V((1,-.1,-.7)),curl=(6,12,8),thumb=PALM['thumb'])
        g=V((.40,-.335,min(1.06,S.z-.12))); p.update(grip=g+V((0,.035,0)),hl=-Z,hd=nrm(.1,-1,0),elbow=V((.7,.4,-1)),r=.04,curl=(50,70,44)); [p.update(hd=(lambda v:V((v.x,v.y,0)).normalized())((F.solve(p),F.wrp-F.elp)[1])) for _ in range(3)]; return s.both(F,q,p)
    def gearpose(s,F,t): s.pl.matrix_world=s.M
class BarPike(BB):
    """hands on the bar: from a long plank the hips go up and the bar rolls towards the feet"""
    prim=['abs']; sec=['lower_back','front_delts']; cam=CAM(66,9,.48,5.2,.0); lift='first'; plate=.16; b0=None
    def scene(s,F): measure(F); gear.mat_floor(); s.z=.166
    def at(s,F,b,ln,pt):
        p=prone(F,b,.86,pt); p.update(chestR=rot(X,ln),pelvisR=rot(X,lerp(90-b,ln,.72)),headR=rot(X,ln-10),clav=(6,4)); return p
    def pose(s,F,t):
        L=reach(F)*.985
        if s.b0 is None: s.b0=find(lambda b:shoulder(F,s.at(F,b,90-b,66)).z-s.z-L*.985,2,45)
        b=lerp(s.b0,50,t); pt=lerp(66,52,t); k=lerp(.985,.90,t); ln=90-b if t==0 else find(lambda l:-(shoulder(F,s.at(F,b,l,pt)).z-s.z-L*k),60,150); p=s.at(F,b,ln,pt); S=shoulder(F,p); x=F.sh.x+.06; y=S.y-math.sqrt(max(.0,L*L-.06**2-(S.z-s.z)**2)); bar(F,p,(x,y,s.z),X,V((.9,.5,.2)),8); return s.done(F,p)
# ================================================= body weight
class BodyTri(Bare):
    """hands on a fixed bar, the body in one line; only the elbows bend"""
    prim=['triceps']; sec=[]; cam=CAM(48,7,.80,5.2,.0); lift='up'; G=None
    def at(s,F,b): p=prone(F,b,.62,58); p['headR']=rot(X,90-b-4); return p
    def scene(s,F):
        measure(F); p=s.at(F,52); S=shoulder(F,p); R=p['chestR']; L=reach(F)*.985; g=S+R@nrm(0,-.90,-.40)*math.sqrt(L*L-.05**2); s.G=V((.12,g.y,g.z)); st=ST(); gear.cyl((-.62,g.y,g.z),(.62,g.y,g.z),.016,st); [post(k*.62,g.y,g.z+.05) for k in(1,-1)]
    def pose(s,F,t): p=s.at(F,lerp(52,37,t)); p['clav']=(lerp(0,6,t),4); S=shoulder(F,p); bar(F,p,s.G,X,p['chestR']@V((.12,-.25,-1)),-14); return s.done(F,p)
class DumbPush(PushVar):
    """both hands on the end of a dumbbell that stands upright"""
    hz=.25; dx=-.12; fl=(.3,1,.25); prim=['triceps']; sec=['chest','front_delts','abs']; cam=CAM(56,12,.36,4.9,.02)
    def box(s,z,y): rb=RB(); gear.cyl((0,y-.035,.0),(0,y-.035,.085),.088,rb,None,.008); gear.cyl((0,y-.035,z-.085),(0,y-.035,z),.088,rb,None,.008); gear.cyl((0,y-.035,.08),(0,y-.035,z-.08),.017,ST())
    def arm(s,F): d=PushVar.arm(s,F); d['wrist'].x=.046; d['hd']=nrm(-.16,-1,0); return d
class Spider(Climber):
    """from a high plank the knee comes out and up to the elbow, one side after the other"""
    prim=['abs','obliques']; sec=['chest','front_delts','triceps']; cam=CAM(44,18,.32,5.0,.02); reps=1
    def pose(s,F,u):
        D=Climber.pose(s,F,u) if s.p0 is None else None; c=math.sin(2*math.pi*u); p=dict(s.p0); p['pelvis']=p['pelvis']-Z*.02*abs(c); q=other(p); q['wrist']=p['wrist'].copy(); A0=p['ankle']; H=p['pelvis']; k=size(F)
        for e,a in((p,ease01(max(0,c))),(q,ease01(max(0,-c)))): A=A0.lerp(V((.33*k,H.y-.02*k,.20*k)),a)+Z*.05*math.sin(math.pi*a); fR=rot(Z,38*a)@rot(X,66+4*a); e.update(ankle=A,footR=fR,toeR=rot(Z,38*a)@rot(X,70*min(1,a*4)),knee=V((.12,-1,-.25)).lerp(p['pelvisR']@-Y,1-min(1,a*5)).lerp(V((1.1,-.7,.35)),a))
        return s.both(F,p,q)
class LegLift(BandLeg):
    """standing on one leg, the straight left leg goes back"""
    prim=['glutes']; sec=['hamstrings']; a0,a1=0,34; cam=CAM(108,7,.90,4.7,.05)
    def scene(s,F): F.only=1
    def gearpose(s,F,t): pass
class FloorHam(Two):
    """kneeling with the ankles held, the body lowers in one line"""
    floor=-.012; prim=['hamstrings']; sec=['glutes','calves','lower_back']; cam=CAM(104,9,.56,5.2,-.10); lift='up'
    def scene(s,F): gear.mat_floor(); s.ky=.16; y=s.ky+F.shin*.93; gear.cyl((-.30,y,.215),(.30,y,.215),.055,PD(),None,.012); [(gear.box((k*.33,y,.12),(.05,.07,.24),FR())) for k in(1,-1)]
    def pose(s,F,t):
        a=lerp(2,70,t); r=math.radians(a); kn=V((.10,s.ky,.062)); H=kn+V((0,-math.sin(r),math.cos(r)))*F.thigh*.998; A=V((.10,s.ky+F.shin*.985,.095)); R=rot(X,a+2); p=dict(pelvis=V((0,H.y,H.z)),pelvisR=rot(X,a+1),chestR=R,headR=rot(X,a-8*t),ankle=A,footR=rot(X,66),toeR=rot(X,30),knee=V((.03,-1,-.35)),clav=(0,8)); e=ease01((t-.25)/.75); fk(F,p,R@vslerp(nrm(.18,-.25,-1),nrm(.55,-.75,-.25),e),vslerp(R@nrm(-.42,-.55,.55),nrm(.02,-.45,-1),e),vslerp(R@nrm(.3,.2,-1),nrm(1,-.1,0),e)); p.update(REST); q=other(p); q['wrist']=p['wrist'].copy(); return s.both(F,p,q)
class TwistCrunch(Crunch):
    """knees bent, the trunk curls up and turns to one side"""
    prim=['obliques']; sec=['abs']; cam=CAM(54,16,.26,4.6,.02)
    def pose(s,F,t): p=onfloor(F); w=28*t; p['chestR']=rot(X,-90+36*t)@rot(Z,w); p['pelvisR']=rot(X,-90-4*t); p['headR']=rot(X,-84+42*t)@rot(Z,w*.5); p['clav']=(4,0); q=other(p); nape(F,p); nape(F,q); D=F.solve2(p,q); s.check=dict(oarm=1000*F.other['armres']); return D
class SideCrunch(Two):
    """both knees dropped to one side, the shoulders stay square and curl up"""
    floor=-.012; prim=['obliques']; sec=['abs']; cam=CAM(40,20,.24,4.7,.0); lift='first'
    def scene(s,F): gear.mat_floor()
    def leg(s,F,e,m,z):
        h=e['pelvis']+e['pelvisR']@V((F.hip.x,0,0)); f=(lambda v:v) if m>0 else mirror; u=f(nrm(.66,-.75,0)); dz=(z-h.z)/F.thigh; u=V((u.x,u.y,0)).normalized()*math.sqrt(1-dz*dz)+Z*dz; k=h+u*F.thigh*.998; w=f(nrm(-.45,-.90,0)); A=k+w*F.shin*.998; A.z=max(.055,z-.01); R=soleof(-w,f(nrm(.9,-.45,0))); mid=(h+A)/2; e.update(ankle=A,footR=R,toeR=R,knee=(k-mid).normalized())
    def pose(s,F,t):
        p=supine(F,0,0,.06,.12); p['pelvis'].z+=.02; p['pelvisR']=rot(X,-90)@rot(Z,46); p['chestR']=rot(X,-90+34*t)@rot(Z,10); p['headR']=rot(X,-84+42*t)@rot(Z,4); p['clav']=(4,0); q=other(p); s.leg(F,p,1,.075); s.leg(F,q,-1,.20); nape(F,p); nape(F,q); return s.both(F,p,q)
class ElbowKnee(Two):
    """the left ankle on the right knee; the right elbow goes to the left knee"""
    floor=-.012; prim=['abs','obliques']; sec=[]; cam=CAM(30,20,.30,4.7,.0); lift='first'
    def scene(s,F): gear.mat_floor()
    def pose(s,F,t):
        p=onfloor(F); p['chestR']=rot(X,-90+38*t)@rot(Z,30*t); p['pelvisR']=rot(X,-90-4*t); p['headR']=rot(X,-84+42*t)@rot(Z,16*t); p['clav']=(4,0); q=other(p); F.solve(dict(q,wrist=V((.3,0,.8)),hd=-Z,hl=X,elbow=Y)); K=mirror(F.kneep); A=K+V((.02,-.045,.115)); R=soleof(nrm(.86,.20,.40),nrm(-.30,-.75,.62)); p.update(ankle=A,footR=R,toeR=R,knee=V((1,.1,.25))); nape(F,q); S=shoulder(F,p); p.pop('grip',None); p.update(ARMS_DOWN(F,0)); w=V((F.sh.x+.30,.28,.032))-S; w=S+w.normalized()*min(w.length,F.arm*.97); p.update(wrist=V((w.x,w.y,max(.032,w.z))),hd=nrm(.6,-1,0),hl=nrm(1,.6,0)); return s.both(F,p,q)
class BottomsUp(LegPullIn):
    """the knees come to the chest, then the legs go straight up and lift the hips"""
    lift='cycle'; cam=CAM(66,11,.48,5.1,-.10); K=keys([(0,dict(a=5,b=4,r=0)),(.05,dict(a=5,b=4,r=0)),(.27,dict(a=122,b=12,r=6)),(.33,dict(a=124,b=16,r=8)),(.50,dict(a=92,b=90,r=34)),(.56,dict(a=92,b=90,r=34)),(.72,dict(a=124,b=16,r=8)),(.78,dict(a=120,b=10,r=5)),(.97,dict(a=5,b=4,r=0)),(1,dict(a=5,b=4,r=0))],False)
    def glow(s,u): return .6+.4*clamp((u-.05)/.15)*clamp((.95-u)/.15)
    def pose(s,F,t):
        p=s.base(F); S0=shoulder(F,p); r=max(0,s.K('r',t)); p['pelvisR']=rot(X,-90-r); p['chestR']=rot(X,-90-r*.34); S=shoulder(F,p); p['pelvis']=p['pelvis']+S0-S; p['pelvis'].x=0; s.leg(F,p,s.K('a',t),s.K('b',t)); s.arms(F,p); q=other(p); q['wrist']=p['wrist'].copy(); return s.both(F,p,q)
class SideLie(Two):
    """on the right side, the head on the lower arm"""
    floor=-.012; lift='first'; cam=CAM(14,16,.26,4.6,0,.02); only=1; lift0=0; legup=0
    def scene(s,F): gear.box((0,0,-.006),(2.05,.72,.012),gear.mat('Mat',(.10,.16,.30),.8),None,.004); F.only=1
    def base(s,F,c=0,l=0):
        k=size(F); p=dict(pelvis=V((.12*k,.03,.165*k)),pelvisR=rot(Y,-90+c*.15),chestR=rot(Y,-90+3+c),headR=rot(Y,-90+8+c*.9),clav=(0,4)); q=other(p,clav=(8,6)); L=F.thigh+F.shin
        h=p['pelvis']+p['pelvisR']@V((F.hip.x,0,0)); a=math.radians(l); d=V((math.cos(a),-.10,math.sin(a)-.075)).normalized(); A=h+d*L*.992; A.z=max(A.z,.155); d=(A-h).normalized(); R=soleof(-d,-Y); p.update(ankle=A,footR=R,toeR=R,knee=-Y)
        h=q['pelvis']+q['pelvisR']@V((F.hip.x,0,0)); d=V((-math.cos(.03),-.06,-.02)).normalized(); A=h+d*L*.99; A.z=.052; R=soleof(-(A-h).normalized(),-Y); q.update(ankle=A,footR=R,toeR=R,knee=-Y)
        S=shoulder(F,q); dz=(.050-S.z)/(F.ua+F.fa); fk(F,q,V((1,-.34,dz-.02)),V((1,-.10,dz)),nrm(.1,1,0)); q.update(REST); return p,q
class SideExternal(SideLie):
    """the elbow on the side, the forearm turns up with a dumbbell"""
    prim=['rear_delts','side_delts']; sec=[]
    def scene(s,F): SideLie.scene(s,F); s.db=gear.dumbbell()
    def pose(s,F,t): p,q=s.base(F); a=math.radians(lerp(-22,68,t)); fk(F,p,nrm(1,-.05,.02),V((.04,-math.cos(a),math.sin(a))),X); D=s.both(F,p,q); s.ax=(D['wrist.L'].to_3x3()@F.hl).normalized(); return D
    def gearpose(s,F,t): gear.along(s.db,s.g-s.ax*.014,s.ax)
class SideJack(SideLie):
    """the top leg and the trunk come up towards each other"""
    prim=['obliques']; sec=['abs']; cam=CAM(12,10,.36,4.8,0,.02)
    def pose(s,F,t):
        p,q=s.base(F,26*t,38*t); nape(F,p); S=shoulder(F,q); fk(F,q,nrm(.20,-1,lerp(-.28,-.62,t)),nrm(-.10,-1,-.12),X); q.update(PALM); w=q['wrist']; q['wrist']=V((w.x,w.y,.035)); q['hd']=-Y; return s.both(F,p,q)
# ================================================= cables
class Handles(Two):
    """a handle in each hand, each on its own cable"""
    def scene(s,F): s.T=s.station(F); rb=RB(); s.han=[gear.rod(.015,rb) for _ in(0,1)]; s.ro=[gear.rod(.005,rb) for _ in range(4)]; s.pose(F,0); s.gearpose(F,0)
    def both(s,F,p,q): D=Two.both(s,F,p,q); s.h=[(s.g,(D['wrist.L'].to_3x3()@F.hl).normalized()),(s.g2,mirror(F.other['ax']).normalized())]; return D
    def gearpose(s,F,t):
        for i,(g,ax) in enumerate(s.h): a,b=g-ax*.055,g+ax*.055; T=s.T[i]; u=(T['pul']-g).normalized(); J=g+u*.13; gear.stretch(s.han[i],a,b); gear.stretch(s.ro[2*i],a,J); gear.stretch(s.ro[2*i+1],b,J); haul(T,J)
class CableAltPress(Handles):
    prim=['front_delts','side_delts']; sec=['triceps']; cam=CAM(30,7,1.05,6.2,.12); lift='cycle'; span=.58; halves=Duo.halves; glow=Duo.glow; station=CableOverPress.station
    def pose(s,F,u):
        p=stand(F,lean=2); q=other(p)
        for e,t in zip((p,q),s.halves(u)): e['clav']=(lerp(0,12,t),0); fk(F,e,vslerp(nrm(.72,-.42,-.55),nrm(.24,-.05,1),t),vslerp(nrm(.06,0,1),nrm(-.08,0,1),t),X,-6)
        return s.both(F,p,q)
class CableDead(Crossover):
    """a low cable on each side: sit down between them and stand up"""
    prim=['quads']; sec=['glutes','hamstrings','lower_back','forearms']; cam=CAM(40,8,.86,5.9,.05); lift='up'
    def station(s,F): return [tower(.42,.14,x=k*.60,side=-1,arm=.40,top=1.9) for k in(1,-1)]
    def pose(s,F,t): p=bent(F,lerp(176,78,t),lerp(1,34,t),lambda F,p:shoulder(F,p).y-.0,x=.15,toe=14,tilt=.9,knee_out=4); fk(F,p,nrm(.22,.0,-1),nrm(.08,-.02,-1),Y); return s.done(F,p)
class CableSeatCrunch(RopeStandCrunch):
    """sitting with the back to the stack"""
    cam=CAM(60,9,.84,5.2,.12)
    def station(s,F): s.sz=SEATZ(F); gear.stool(s.sz,0); return tower(.92,1.80,side=-1,arm=.34)
    def pose(s,F,t): ln=lerp(2,54,t); p=seat(F,s.sz,0,ln); p.update(pelvisR=rot(X,ln*.22),headR=rot(X,ln*1.08),clav=(4,6)); R=p['chestR']; fk(F,p,R@nrm(.22,-.62,-.72),R@nrm(-.16,.10,1),R@nrm(.55,.50,0)); s.check={}; return s.done(F,p)
class CableTwistCrunch(Two):
    """kneeling under the cable: curl down towards one knee, then towards the other"""
    prim=['abs','obliques']; sec=[]; cam=CAM(50,10,.72,5.3,-.28); lift='cycle'; span=.50; halves=Duo.halves; glow=Duo.glow; station=CableCrunch.station
    def scene(s,F): s.T=s.station(F); rb=RB(); s.ro=[gear.rod(.013,rb) for _ in(0,1)]; s.kn=[gear.rod(.021,rb) for _ in(0,1)]; s.link=gear.rod(.008,ST()); s.pose(F,0); s.gearpose(F,0)
    def pose(s,F,u):
        a,b=s.halves(u); t=max(a,b); w=26*(a-b); kz=.075; ln=lerp(14,74,t); p=dict(pelvis=V((0,lerp(.05,.14,t),kz+F.thigh*.985)),pelvisR=rot(X,lerp(8,24,t)),chestR=rot(X,ln)@rot(Z,w),headR=rot(X,ln+12)@rot(Z,w*.8),ankle=V((.12,.02+F.shin*.985,.10)),footR=rot(X,72),knee=V((.03,-1,-.35)),clav=(8,8)); q=other(p)
        for e in(p,q): R=e['chestR']; fk(F,e,R@nrm(.22,-.62,.55),R@nrm(-.52,.18,.86),R@nrm(.1,-.2,-1))
        D=s.both(F,p,q); s.h=[(s.g,(D['wrist.L'].to_3x3()@F.hl).normalized()),(s.g2,mirror(F.other['ax']).normalized())]; return D
    def gearpose(s,F,t):
        P=s.T['pul']; m=(s.h[0][0]+s.h[1][0])/2; u=(P-m).normalized(); J=m+u*.14
        for i,(g,ax) in enumerate(s.h): far=g+ax*.07; gear.stretch(s.ro[i],J,far); gear.stretch(s.kn[i],far,far+ax*.03)
        gear.stretch(s.link,J,J+u*.05); haul(s.T,J+u*.05)
class CableSideBend(CableOne):
    """the left hand holds a high handle beside the head; the trunk bends down to that side"""
    prim=['obliques']; sec=['abs']; cam=CAM(8,7,1.04,5.6,0,.22)
    def station(s,F): return tower(.12,2.04,x=.88,side=-1,arm=.14,top=2.2)
    def pose(s,F,t):
        w=lerp(-7,30,t); p=stand(F,x=.15); p.update(pelvisR=rot(Y,w*.12),chestR=rot(Y,w),headR=rot(Y,w*.8),clav=(8,0)); q=other(p,clav=(0,0)); R=p['chestR']; fk(F,p,R@nrm(.92,-.20,.10),R@nrm(-.18,-.12,1),R@nrm(.2,-1,.1)); onhip(F,q); return s.two(F,p,q)
class PallofTurn(Pallof):
    """press the handle out, turn away from the cable, and back"""
    prim=['obliques','abs']; sec=['chest','front_delts','triceps']; lift='cycle'; K=keys([(0,dict(a=0,w=0)),(.04,dict(a=0,w=0)),(.24,dict(a=1,w=0)),(.29,dict(a=1,w=0)),(.47,dict(a=1,w=48)),(.53,dict(a=1,w=48)),(.71,dict(a=1,w=0)),(.75,dict(a=1,w=0)),(.96,dict(a=0,w=0)),(1,dict(a=0,w=0))],False)
    def glow(s,u): return .6+.4*clamp((u-.05)/.15)*clamp((.95-u)/.15)
    def pose(s,F,t):
        a,w=clamp(s.K('a',t)),max(0,s.K('w',t)); T=rot(Z,w); p=bent(F,164,4,lambda F,p:shoulder(F,p).y-.03,x=.17); c0=p['pelvis']; p.update(chestR=T@p['chestR'],pelvisR=rot(Z,w*.45)@p['pelvisR'],headR=rot(Z,w*.9)@p['headR']); q=other(p); S=V((F.sh.x,F.sh.y,0)); shoulder(F,p); M=F.chest@V((0,F.sh.y,F.sh.z)); y=lerp(F.front-F.sh.y-.075,-math.sqrt((F.arm*.985)**2-F.sh.x**2)-.055,a); c=M+T@V((0,y,-.17)); s.c=c
        for e,x,f,W in((p,.040,(lambda v:v),T),(q,.052,mirror,rot(Z,-w))): e.update(wrist=f(c)+W@V((x,.075,0)),hd=W@nrm(-.45,-1,0),hl=-Z,elbow=W@V((1,.2,-.8)),curl=(66,80,46),r=.015)
        return s.both(F,p,q)
# ================================================= dumbbells
class DBCleanUp(Flow):
    """two dumbbells from the floor to the shoulders"""
    sides='LR'; sym=True; x=.14; toe=10; prim=['hamstrings']; sec=['glutes','quads','lower_back','calves','neck_traps','front_delts','forearms']; cam=CAM(44,8,.92,5.0,-.05); hot=(.05,.48)
    def scene(s,F): s.db=[gear.dumbbell(),gear.dumbbell()]
    def keys(s):
        lo=s.low(s.F,52,'dbside',.13,-.0); return [(0,dict(lo,A='dbside')),(.05,dict(lo,A='dbside')),(.24,dict(y=.05,h=.93,ln=20,A='dbside')),(.30,dict(TOES,A='dbside',up=6)),(.37,dict(y=.01,h=.95,ln=0,p=4,p2=4,A='turn',up=6)),(.44,dict(CATCH,A='rack',up=2)),(.50,dict(CATCH,A='rack')),(.60,dict(UP,A='rack')),(.66,dict(UP,A='rack')),(.76,dict(UP,ln=3,A='turn',up=2)),(.83,dict(y=.05,h=.94,ln=18,A='dbside',up=0)),(.97,dict(lo,A='dbside')),(1,dict(lo,A='dbside'))]
    def gearpose(s,F,t):
        for o,k in zip(s.db,'LR'): g,d,l,n=hand(F,k); gear.along(o,g-l*.014,l)
class LyingTurn(LyingRearOne):
    """face down, the upper arm out to the side; the forearm hangs and turns"""
    prim=['forearms']; sec=[]; cam=CAM(30,10,.74,4.0,-.25,.18); th=(20,160)
    def pose(s,F,t):
        p=dict(s.body(F)); p['clav']=(0,2); a=math.radians(lerp(*s.th,t)); fk(F,p,nrm(1,-.10,-.02),nrm(.02,-.04,-1),V((-math.cos(a),math.sin(a),0))); q=s.rest(F,dict(s.body(F),clav=(0,0))); return s.two(F,p,q)
class LyingTurnUp(LyingTurn): th=(160,20)
class ReverseExternal(InclineRearDelt):
    """raise the elbows out, then turn the forearms up"""
    prim=['rear_delts','side_delts']; sec=['mid_back']; lift='cycle'; K=keys([(0,dict(a=0,b=0)),(.04,dict(a=0,b=0)),(.26,dict(a=1,b=0)),(.30,dict(a=1,b=0)),(.48,dict(a=1,b=1)),(.54,dict(a=1,b=1)),(.72,dict(a=1,b=0)),(.76,dict(a=1,b=0)),(.97,dict(a=0,b=0)),(1,dict(a=0,b=0))],False)
    def glow(s,u): return .6+.4*clamp(s.K('a',u))
    def pose(s,F,t):
        a,b=clamp(s.K('a',t)),clamp(s.K('b',t)); p=s.body(F); p['clav']=(0,lerp(8,-4,a)); R=s.R; fk(F,p,vslerp(nrm(.06,-.06,-1),nrm(1,-.10,-.04),a),vslerp(nrm(.0,-.05,-1),R@nrm(.06,-.10,1),b),vslerp(vslerp(Y,nrm(1,.25,0),a),X,b)); return s.done(F,p)
class IronCross(DBSquat):
    """arms straight in front; they open to the sides as the body squats"""
    prim=['side_delts','front_delts']; sec=['chest','quads','glutes','hamstrings','lower_back','neck_traps']; cam=CAM(34,10,.92,5.2,-.10); K=70
    def pose(s,F,t): p=s.legs(F,t); a=math.radians(lerp(4,86,t)); p['clav']=(2,lerp(6,-5,t)); d=V((math.sin(a),-math.cos(a),-.02)); fk(F,p,d+V((.03,0,0)),d,nrm(0,0,-1)); return s.done(F,p)
class SpellCast(KBPirate):
    """a dumbbell in each hand, both swing together from hip to shoulder height, side to side"""
    w=.15; tn=0; prim=['abs','obliques']; sec=['front_delts','side_delts','glutes']
    def scene(s,F): s.db=[gear.dumbbell(),gear.dumbbell()]
    def gearpose(s,F,t):
        for o,k in zip(s.db,'LR'): g,d,l,n=hand(F,k); gear.along(o,g-l*.014,l)
class SupineCurl(DBBench):
    """flat on a high bench, the arms hang down beside it"""
    prim=['biceps']; sec=['forearms']; lift='first'; cam=CAM(62,12,.72,4.5,.08)
    def bz(s,F): return .72
    def scene(s,F): DBBench.scene(s,F); gear.box((0,s.body(F)['ankle'].y-.05,.13),(.60,.34,.26),PD(),None,.02)
    def body(s,F): p=DBBench.body(s,F); p['ankle'].z+=.26; p['clav']=(-2,-2); return p
    def pose(s,F,t): p=s.body(F); fk(F,p,nrm(.17,.06,-1),sag(lerp(4,128,t),.06),-X); return s.done(F,p)
class OverBenchCurl(Solo,Arms):
    """standing behind an incline bench, the upper arm along its back pad"""
    prim=['biceps']; sec=['forearms']; cam=CAM(54,8,.98,4.6,-.12); A=42
    def scene(s,F):
        measure(F); p=s.stance(F); S=shoulder(F,p); u=sag(s.A); n=V((0,-math.cos(math.radians(s.A)),math.sin(math.radians(s.A)))); n=V((0,-abs(u.z),abs(u.y))); m=S+u*F.ua*.80-n*.085; fr=FR(); gear.box((0,m.y,m.z),(.30,.07,.70),PD(),None,.026,rot(X,-s.A)); b=m+u*.33; gear.stretch(gear.rod(.028,fr),m-n*.04,(0,m.y-.28,.06)); gear.box((0,m.y-.30,.03),(.08,.95,.06),fr); [gear.box((0,m.y-.30+k,.03),(.55,.08,.06),fr) for k in(-.44,.44)]; gear.box((0,m.y-.62,.42),(.30,.36,.07),PD(),None,.022); gear.box((0,m.y-.62,.22),(.06,.06,.36),fr)
    def stance(s,F): p=stand(F,lean=10,x=.14,y=-.02); p['clav']=(0,8); return p
    def pose(s,F,t): p=s.stance(F); q=onhip(F,dict(p,clav=(0,2))); fk(F,p,sag(s.A,-.02),sag(lerp(s.A+8,146,t),.0),-X); return s.two(F,p,q)
# ================================================= jumps
CROUCH=dict(y=.20,h=.70,ln=36,p=0,p2=0,z=0,z2=0,A='back'); PUSH=dict(y=-.01,h=1.01,ln=3,p=40,p2=40,z=0,z2=0); SOFT=dict(y=.14,h=.80,ln=24,p=0,p2=0,z=0,z2=0,f=0,f2=0)
class Jump(Flow):
    """a dip, a jump and a soft landing; AIR: the moment at the top"""
    sym=True; x=.13; toe=8; top='reach'; prim=['quads']; sec=['calves','glutes','hamstrings']; cam=CAM(58,7,1.02,6.0); hot=(.10,.72); AIR={}
    def keys(s): return [(0,dict(UP,**TOGETHER,A='idle')),(.06,dict(UP)),(.26,dict(CROUCH)),(.30,dict(CROUCH)),(.345,dict(A='bal')),(.39,dict(PUSH,A='fwd' if s.top=='reach' else s.top)),(.44,dict(A=s.top)),(.50,dict(dict(y=-.0,ln=3,A=s.top),**s.AIR)),(.62,dict(y=-.01,h=1.01,ln=4,p=34,p2=34,z=.02,z2=.02,f=0,f2=0,A='fwd' if s.top=='reach' else s.top)),(.72,dict(SOFT,A='idle')),(.90,dict(UP,A='idle')),(1,dict(UP,A='idle'))]
class RocketJump(Jump): AIR=dict(h=1.27,z=.27,z2=.27,p=52,p2=52)
class TuckJump(Jump): prim=['hamstrings']; sec=['quads','glutes','calves','abs']; top='bal'; AIR=dict(h=1.24,z=.74,z2=.74,f=-.10,f2=-.10,p=16,p2=16,ln=12)
class ButtKick(Jump): top='bal'; AIR=dict(h=1.25,z=.86,z2=.86,f=.34,f2=.34,p=86,p2=86,ln=4)
SPL=lambda a,b:dict(y=.05,h=.62,ln=4,z=0,z2=0,f=a,f2=b,p=0 if a<b else 52,p2=0 if b<a else 52)
class SplitJump(Jump):
    """from a split stance straight up, and back down into it"""
    cam=CAM(64,7,.92,5.8); hot=(.06,.66); sw=False; A0=(-.36,.44)
    def keys(s):
        a,b=s.A0; lo=SPL(a,b); hi=dict(y=.02,h=.90,ln=2,z=0,z2=0,f=a,f2=b,p=14,p2=62); return [(0,dict(lo,A='back')),(.08,dict(lo,A='back')),(.17,dict(A='bal')),(.24,dict(hi,A='fwd')),(.38,dict(h=1.14,y=.02,ln=2,z=.24,z2=.24,f=a*.7,f2=b*.7,p=38,p2=60,A='reach')),(.52,dict(hi,A='fwd')),(.68,dict(lo,A='bal')),(.90,dict(lo,A='back')),(1,dict(lo,A='back'))]
class ScissorJump(SplitJump):
    """the legs change places in the air"""
    hot=(.0,1.1)
    def keys(s):
        a,b=-.36,.44
        def half(u,a,b):
            lo=SPL(a,b); return [(u,dict(lo,A='back')),(u+.05,dict(lo,A='back')),(u+.11,dict(A='bal')),(u+.16,dict(y=.02,h=.92,ln=2,z=0,z2=0,f=a,f2=b,p=14 if a<b else 62,p2=62 if a<b else 14,A='fwd')),(u+.25,dict(h=1.14,y=.02,ln=2,z=.22 if a<b else .26,z2=.26 if a<b else .22,f=0,f2=0,p=46,p2=46,A='reach')),(u+.34,dict(y=.02,h=.92,ln=2,z=0,z2=0,f=b,f2=a,p=14 if b<a else 62,p2=62 if b<a else 14,A='fwd')),(u+.44,dict(SPL(b,a),A='bal'))]
        return half(0,a,b)+half(.5,b,a)+[(1,dict(SPL(a,b),A='back'))]
class StarJump(Jump):
    """from a crouch up into a star: arms and legs wide"""
    cam=CAM(24,7,1.02,6.0); top='star'; sec=['calves','glutes','hamstrings','side_delts']; AIR=dict(h=1.24,z=.30,z2=.30,x=.42,p=40,p2=40)
    def keys(s): k=Jump.keys(s); [d.update(x=s.x) for u,d in k if u<.45 or u>.6]; return k
class FarmersWalk(Flow):
    """walking on the spot with a heavy dumbbell in each hand"""
    sym=True; x=.095; toe=6; prim=['forearms']; sec=['abs','glutes','hamstrings','quads','calves','lower_back','neck_traps']; cam=CAM(40,7,.92,4.9); hot=(-1,2)
    def scene(s,F): s.db=[gear.dumbbell(),gear.dumbbell()]
    gearpose=DBCleanUp.gearpose
    def keys(s): return [(0,dict(UP,A='dbside')),(1,dict(UP,A='dbside'))]
    def setup(s,F):
        Flow.setup(s,F); K=s.K
        def step(u):
            u%=1
            if u<.6: a=u/.6; return lerp(-.24,.24,a),0.,34*ease01((a-.55)/.45)
            a=(u-.6)/.4; return lerp(.24,-.24,ease01(a)),.075*math.sin(math.pi*a)**2,lerp(34,0,ease01(a*1.15))
        def W(n,t):
            u=2*t; f,z,p=step(u); f2,z2,p2=step(u+.5); return dict(f=f,z=z,p=p,f2=f2,z2=z2,p2=p2,y=0.,h=.945+.010*math.cos(4*math.pi*(u-.30)),ln=3.,tw=5*math.cos(2*math.pi*u),up=0.,up2=0.).get(n,None) if n in('f','z','p','f2','z2','p2','y','h','ln','tw','up','up2') else K(n,t)
        s.K=W
VAR11={'Bent_Over_One-Arm_Long_Bar_Row':LandRow1,'Landmine_180s':Land180,'Landmine_Linear_Jammer':LandJam,'Single-Arm_Linear_Jammer':LandJam1,'Car_Drivers':CarDriver,'Decline_Close-Grip_Bench_To_Skull_Crusher':DecPressSkull,'Front_Raise_And_Pullover':RaisePull,'Incline_Bench_Pull':BenchPull,'Anti-Gravity_Press':AntiGravity,'Wide-Grip_Decline_Barbell_Pullover':WidePullover,'Jefferson_Squats':Jefferson,'One-Arm_Side_Deadlift':SideDead,'One_Arm_Floor_Press':OneFloor,'Press_Sit-Up':PressSitUp,'Seated_Close-Grip_Concentration_Barbell_Curl':SeatCloseCurl,'Weighted_Sissy_Squat':SissyPlate,'Barbell_Ab_Rollout':BarPike,
'Body_Tricep_Press':BodyTri,'Close-Grip_Push-Up_off_of_a_Dumbbell':DumbPush,'Spider_Crawl':Spider,'Leg_Lift':LegLift,'Natural_Glute_Ham_Raise':FloorHam,'Oblique_Crunches':TwistCrunch,'Oblique_Crunches_-_On_The_Floor':SideCrunch,'Elbow_to_Knee':ElbowKnee,'Bottoms_Up':BottomsUp,'Side_Jackknife':SideJack,
'Alternating_Cable_Shoulder_Press':CableAltPress,'Cable_Deadlifts':CableDead,'Cable_Seated_Crunch':CableSeatCrunch,'Kneeling_Cable_Crunch_With_Alternating_Oblique_Twists':CableTwistCrunch,'One-Arm_High-Pulley_Cable_Side_Bends':CableSideBend,'Pallof_Press_With_Rotation':PallofTurn,
'Dumbbell_Clean':DBCleanUp,'Dumbbell_Lying_Pronation':LyingTurn,'Dumbbell_Lying_Supination':LyingTurnUp,'External_Rotation':SideExternal,'Reverse_Flyes_With_External_Rotation':ReverseExternal,'Iron_Cross':IronCross,'Spell_Caster':SpellCast,'Lying_Supine_Dumbbell_Curl':SupineCurl,'Standing_One-Arm_Dumbbell_Curl_Over_Incline_Bench':OverBenchCurl,
'Star_Jump':StarJump,'Farmers_Walk':FarmersWalk,'Rocket_Jump':RocketJump,'Knee_Tuck_Jump':TuckJump,'Double_Leg_Butt_Kick':ButtKick,'Split_Jump':SplitJump,'Scissors_Jump':ScissorJump}
VARIATIONS11={'fedb:'+k:v for k,v in VAR11.items()}
