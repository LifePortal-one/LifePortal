"""Cable stations, machines and body-weight exercises."""
from kit import *
from free import CAM,BBCurl,BentRow
from exercises import PushUp,prone,level
FR,ST,RB,AC,PD=gear.FRAME,gear.STEEL,gear.RUB,gear.ACC,gear.PAD
# ================================================= cables
def tower(y,h,x=0,top=2.16,side=1,width=.17,arm=.30):
    """weight stack with a pulley at height h on the side the figure is on (side=1: the figure is at +y)"""
    fr,st,rb,ac=FR(),ST(),RB(),AC(); o=lambda a,b,c:(x+a,y+b,c)
    for k in(width,-width): gear.box(o(k,0,top/2),(.06,.09,top),fr)
    gear.box(o(0,0,top-.03),(2*width+.06,.09,.07),fr); gear.box(o(0,0,.03),(.56,.50,.06),fr)
    for k in(.07,-.07): gear.cyl(o(k,0,.06),o(k,0,top-.05),.010,st)
    gear.box(o(0,0,.30),(.25,.10,.40),rb,None,.006); k=gear.box(o(0,0,0),(.25,.10,.20),ac,None,.006)
    gear.box(o(0,side*arm/2,h),(.05,arm,.05),fr) ; gear.box(o(0,side*.05,h),(2*width+.10,.05,.09),fr)
    P=V(o(0,side*(arm+.03),h-.03 if h>1 else h+.03)); gear.cyl(P+V((-.014,0,0)),P+V((.014,0,0)),.05,rb); return dict(stack=k,pul=P,x=x,y=y,rod=gear.rod(.0035,rb),rod2=gear.rod(.0035,rb),L0=None,top=top)
def haul(T,end):
    """cable from the pulley to end; the stack rises by what was pulled out"""
    end=V(end); gear.stretch(T['rod'],end,T['pul']); L=(end-T['pul']).length; T['L0']=T['L0'] or L; z=.605+max(0,L-T['L0']); T['stack'].location=(T['x'],T['y'],z); gear.stretch(T['rod2'],(T['x'],T['y'],z+.1),(T['x'],T['y'],T['top']-.06))
class Cable:
    att='bar'; bw=.27; lift='first'; floor=0
    def setup(s,F):
        measure(F); s.T=s.station(F); st,rb=ST(),RB()
        if s.att=='bar':
            s.bar=gear.empty('Bar'); gear.cyl((-s.bw,0,0),(s.bw,0,0),.0135,st,s.bar); [gear.cyl((k*s.bw,0,0),(k*(s.bw+.015),0,0),.018,rb,s.bar,.003) for k in(1,-1)]; s.link=gear.rod(.008,st)
        elif s.att=='rope': s.ro=[gear.rod(.013,rb) for _ in(0,1)]; s.kn=[gear.rod(.021,rb) for _ in(0,1)]; s.link=gear.rod(.008,st)
        elif s.att=='v': s.ro=[gear.rod(.009,st) for _ in range(4)]; s.han=[gear.rod(.015,rb) for _ in(0,1)]; s.link=gear.rod(.008,st)
        elif s.att=='d': s.han=[gear.rod(.015,rb) for _ in(0,1)]; s.ro=[gear.rod(.005,rb) for _ in range(4)]
        s.pose(F,0); s.gearpose(F,0)
    def done(s,F,p):
        D=F.solve(p); s.g=F.gripp.copy(); s.ax=(D['wrist.L'].to_3x3()@F.hl).normalized(); s.d=(D['wrist.L'].to_3x3()@F.hd).normalized(); s.check=dict(elbow_deg=ang(F.shp,F.elp,F.wrp),knee=ang(F.hipp,F.kneep,p['ankle'])); return D
    def gearpose(s,F,t):
        P=s.T['pul'] if s.att!='d' else None
        if s.att=='bar':
            c=V((0,s.g.y,s.g.z)); s.bar.location=c; u=(P-c).normalized(); gear.stretch(s.link,c,c+u*.07); haul(s.T,c+u*.07)
        elif s.att=='rope':
            # each hand holds one end; the ends stick out past the little finger side away from the cable
            if not hasattr(s,'lead'): s.lead=-1 if (s.g-s.ax-P).length<(s.g+s.ax-P).length else 1   # chosen once, at the start: per frame the rope flips over
            top=s.g+s.ax*.07*s.lead; far=s.g*2-top; m=V((0,top.y,top.z)); u=(P-m).normalized(); J=m+u*max(.04,abs(top.x)*.9+.02)
            for i,k in((0,1),(1,-1)): f=lambda q:V((k*q.x,q.y,q.z)); gear.stretch(s.ro[i],J,f(far)); gear.stretch(s.kn[i],f(far),f(far+(far-top).normalized()*.03)); 
            gear.stretch(s.ro[0],J,far) ; gear.stretch(s.link,J,J+u*.05); haul(s.T,J+u*.05)
        elif s.att=='v':
            m=V((0,s.g.y,s.g.z)); u=(P-m).normalized(); J=m+u*.13
            for i,k in((0,1),(1,-1)):
                a,b=[V((k*q.x,q.y,q.z)) for q in(s.g-s.ax*.06,s.g+s.ax*.06)]; gear.stretch(s.han[i],a,b); gear.stretch(s.ro[2*i],a,J); gear.stretch(s.ro[2*i+1],b,J)
            gear.stretch(s.link,J,J+u*.04); haul(s.T,J+u*.04)
        else:
            for i,k in((0,1),(1,-1)):
                a,b,g=[V((k*q.x,q.y,q.z)) for q in(s.g-s.ax*.055,s.g+s.ax*.055,s.g)]; T=s.T[i]; u=(T['pul']-g).normalized(); J=g+u*.13; gear.stretch(s.han[i],a,b); gear.stretch(s.ro[2*i],a,J); gear.stretch(s.ro[2*i+1],b,J); haul(T,J)
class CableCurl(Cable):
    prim=['biceps']; sec=['forearms']; cam=CAM(62,7,.95,4.9,-.30)
    def station(s,F): return tower(-.98,.16)
    def pose(s,F,t):
        p=stand(F,lean=-3); S=shoulder(F,p); e=S+V((.10,-.04,-1)).normalized()*F.ua; a=math.radians(lerp(16,132,t)); R=F.fa*.985+F.handlen*.84
        bar(F,p,(F.sh.x+.015,e.y-math.sin(a)*R,e.z-math.cos(a)*R),-X,e-S,0,sag(math.degrees(a))); return s.done(F,p)
class RopePushdown(Cable):
    att='rope'; prim=['triceps']; sec=['forearms']; cam=CAM(112,7,1.02,5.0,-.26)
    def station(s,F): return tower(-.92,2.09,arm=.41)
    def pose(s,F,t):
        p=stand(F,lean=11,y=.035); a=lerp(98,9,t); x=lerp(-.40,.02,t); fk(F,p,V((.02,-.12,-1)),sag(a,x),rot(X,-a)@Y); return s.done(F,p)
class StraightArm(Cable):
    prim=['lats']; sec=['triceps','rear_delts']; cam=CAM(112,8,1.05,5.1,-.28)
    def station(s,F): return tower(-1.05,2.09,arm=.36)
    def pose(s,F,t):
        p=bent(F,166,24,lambda F,p:p['pelvis'].y*.6+shoulder(F,p).y*.4,x=.12); a=lerp(118,14,t); fk(F,p,sag(a,.10),sag(a+9,-.02),X); return s.done(F,p)
class FacePull(Cable):
    att='rope'; prim=['rear_delts','mid_back']; sec=['neck_traps']; cam=CAM(128,16,1.12,5.0,-.25)
    def station(s,F): return tower(-1.35,F.sh.z+.22,arm=.30)
    def pose(s,F,t):
        p=stand(F,lean=-3); p['clav']=(2,lerp(8,-10,t)); u=vslerp(nrm(-.02,-1,.10),nrm(1,-.08,.04),t); f=vslerp(nrm(-.10,-1,.12),nrm(-.05,-.42,.90),t); l=vslerp(nrm(0,-.1,-1),nrm(-.55,-.75,-.40),t); fk(F,p,u,f,l); return s.done(F,p)
class OverheadRope(Cable):
    att='rope'; prim=['triceps']; sec=[]; cam=CAM(58,8,1.05,5.2,.18)
    def station(s,F): return tower(1.15,1.45,side=-1,arm=.30)
    def pose(s,F,t):
        p=bent(F,164,30,lambda F,p:p['pelvis'].y*.6+shoulder(F,p).y*.4,x=.12,head=.8); p['clav']=(9,4); b=lerp(-64,62,t); R=p['chestR']; u=R@nrm(.12,-.20,1); a=math.radians(b); f=V((lerp(-.10,.02,t),-math.sin(a),math.cos(a))); fk(F,p,u,f,V((0,-math.cos(a),-math.sin(a)))); return s.done(F,p)
class Crossover(Cable):
    att='d'; prim=['chest']; sec=['front_delts']; cam=CAM(22,8,1.05,6.6,-.05)
    def station(s,F): return [tower(.10,2.0,x=k*1.35,side=-1,arm=.14) for k in(1,-1)]
    def pose(s,F,t):
        p=bent(F,168,16,lambda F,p:p['pelvis'].y*.5+shoulder(F,p).y*.5,x=.13); p['clav']=(0,lerp(-4,10,t)); u=vslerp(nrm(1,-.10,.08),nrm(.16,-.72,-.70),t); f=vslerp(nrm(1,-.50,.10),nrm(-.30,-.75,-.62),t); l=vslerp(nrm(.2,.1,-1),nrm(.30,.55,-.75),t); fk(F,p,u,f,l); return s.done(F,p)
class Pulldown(Cable):
    bw=.52; gx=.24; l=X; prim=['lats']; sec=['biceps','mid_back']; cam=CAM(128,12,1.12,5.6,-.10); pole=(.65,.10,-1); ez=.0
    def station(s,F):
        z=s.sz=SEATZ(F); T=tower(-.88,2.20,arm=.50,top=2.28); gear.box((0,.02,z-.035),(.34,.36,.07),PD(),None,.024); gear.box((0,.02,(z-.07)/2),(.07,.07,z-.07),FR()); gear.box((0,-.42,.03),(.08,.95,.06),FR()); gear.box((0,.02,.03),(.44,.07,.06),FR())
        y=-F.thigh*.62; gear.cyl((-.24,y,z+.235),(.24,y,z+.235),.055,PD(),None,.01); gear.box((0,y-.10,(z+.235)/2),(.05,.05,z+.235),FR()); gear.box((0,y-.05,z+.225),(.05,.12,.05),FR()); return T
    def pose(s,F,t):
        p=seat(F,s.sz,0,lerp(-6,-18,t),x=.17); p['clav']=(lerp(15,-3,t),lerp(2,-6,t)); S=shoulder(F,p); gx=F.sh.x+s.gx if s.gx is not None else .062; L=reach(F)*.985
        hi=V((gx,S.y-.10,S.z+math.sqrt(L*L-(gx-S.x)**2-.10**2))); c=F.chest@V((0,F.front-.030,F.sh.z-.045)); lo=V((gx,c.y,c.z)); g=hi.lerp(lo,t); g.y=lerp(hi.y,lo.y-.02,min(1,t*1.6)) if t<.62 else lerp(lo.y-.02,lo.y,(t-.62)/.38)
        if s.l.y: 
            p.update(grip=g,hl=s.l,elbow=V(s.pole),curl=FLAT,r=.015,hd=Z)
            for _ in range(5): F.solve(p); v=(F.wrp-F.elp).normalized(); v=v-s.l*v.dot(s.l); p['hd']=v.normalized()
        else: bar(F,p,g,s.l,V(s.pole),0)
        return s.done(F,p)
class VPulldown(Pulldown): att='v'; gx=None; l=-Y; pole=(.55,-.10,-1)
class UnderPulldown(Pulldown): bw=.30; gx=.0; l=-X; pole=(.25,-.05,-1)
class CableRow(Cable):
    att='v'; prim=['mid_back','lats']; sec=['biceps','rear_delts']; cam=CAM(120,14,.62,5.0,-.42)
    def station(s,F):
        s.sz=z=.36; T=tower(-1.62,z+.24,arm=.22,top=1.75); gear.box((0,-.05,z-.035),(.32,.62,.07),PD(),None,.024); gear.box((0,-.75,.12),(.07,1.45,.06),FR()); [gear.box((0,y,(z-.07)/2),(.06,.06,z-.07),FR()) for y in(.10,-.22)]
        s.fy=-(F.thigh+F.shin)*.955; 
        for k in(1,-1): gear.box((k*.17,s.fy-.115,.34),(.15,.02,.30),RB(),None,.006,rot(X,-14))
        gear.box((0,s.fy-.12,.22),(.44,.05,.05),FR()); return T
    def pose(s,F,t):
        ln=lerp(16,-5,t); H=V((0,0,s.sz+.095)); A=V((.17,s.fy+.0,s.sz-.09)); p=dict(pelvis=H,pelvisR=rot(X,ln*.6),chestR=rot(X,ln),headR=rot(X,ln*.3),ankle=A,footR=rot(X,-76)@rot(Z,4),knee=V((.12,-.1,1)),clav=(0,lerp(12,-10,t)))
        S=shoulder(F,p); L=reach(F)*.985; a=V((.055,S.y-L*.965,S.z-L*.20)); c=F.chest@V((0,F.belly-.055,F.sh.z-.26)); g=a.lerp(V((.055,c.y,c.z)),t); l=-Z
        p.update(grip=g,hl=l,elbow=V((.22,.8,-.7)),curl=FLAT,r=.015,hd=-Y)
        for _ in range(5): F.solve(p); v=(F.wrp-F.elp).normalized(); v=v-l*v.dot(l); p['hd']=v.normalized()
        return s.done(F,p)
class CableCrunch(Cable):
    att='rope'; prim=['abs']; sec=['obliques']; cam=CAM(60,9,.72,5.3,-.28)
    def station(s,F): gear.box((0,.12,.01),(.62,1.0,.02),gear.mat('Mat',(.10,.16,.30),.8),None,.004); return tower(-1.00,1.95,arm=.52)
    def pose(s,F,t):
        kz=.075; H=V((0,lerp(.05,.14,t),kz+F.thigh*.985)); ln=lerp(14,78,t); A=V((.12,.02+F.shin*.985,.10)); p=dict(pelvis=H,pelvisR=rot(X,lerp(8,24,t)),chestR=rot(X,ln),headR=rot(X,ln+12),ankle=A,footR=rot(X,72),knee=V((.03,-1,-.35)),clav=(8,8))
        R=p['chestR']; fk(F,p,R@nrm(.22,-.62,.55),R@nrm(-.52,.18,.86),R@nrm(.1,-.2,-1)); s.check={}; return s.done(F,p)
# ================================================= machines
def upright(F,sz,tilt=-4,h=.60,y=0):
    """seat, back pad and frame; returns nothing"""
    gear.stool(sz,y,(F.back-F.hip.y+.012+y,tilt,h))
def grips(n=2): return [gear.rod(.016,RB()) for _ in range(n)]
class Machine:
    lift='first'
    def setup(s,F): measure(F); s.sz=SEATZ(F); s.scene(F); s.pose(F,0); s.first(F)
    def first(s,F): pass
    def done(s,F,p):
        D=F.solve(p); s.g=F.gripp.copy(); s.ax=(D['wrist.L'].to_3x3()@F.hl).normalized(); s.check=dict(elbow_deg=ang(F.shp,F.elp,F.wrp),knee=ang(F.hipp,F.kneep,p['ankle'])); return D
    def hold(s): a,b=s.g-s.ax*.06,s.g+s.ax*.06; return a,b
    def both(s,rods,a,b): gear.stretch(rods[0],a,b); gear.stretch(rods[1],mirror(a),mirror(b))
class ChestPress(Machine):
    prim=['chest']; sec=['triceps','front_delts']; cam=CAM(52,9,.78,4.6,-.05)
    def scene(s,F):
        upright(F,s.sz,-6,.64); fr=FR(); gear.box((0,.42,.80),(.08,.08,1.60),fr); gear.box((0,.42,.03),(.8,.08,.06),fr); gear.cyl((-.44,.42,1.58),(.44,.42,1.58),.025,ST()); s.han=grips(); s.arm=[gear.rod(.021,fr) for _ in(0,1)]; s.fwd=[gear.rod(.017,fr) for _ in(0,1)]
        gear.box((0,.62,.55),(.26,.12,.90),RB(),None,.006); s.st=gear.box((0,.62,1.06),(.27,.13,.10),AC(),None,.006); [gear.cyl((k*.07,.62,.9),(k*.07,.62,1.42),.010,ST()) for k in(1,-1)]
    def pose(s,F,t):
        p=seat(F,s.sz,0,-6); p['clav']=(-2,lerp(-6,3,t)); S=shoulder(F,p); L=reach(F)*.975; c=F.chest@V((0,F.front-.035,F.sh.z-.13)); gx=F.sh.x+.10; a=V((gx,c.y,c.z)); b=V((gx-.05,S.y-math.sqrt(L*L-.05**2-.08**2),S.z-.08)); bar(F,p,a.lerp(b,t),X,V((.8,.35,-.45)),-8,-Y); s.t=t; return s.done(F,p)
    def gearpose(s,F,t):
        a,b=s.hold(); s.both(s.han,a,b); q=V((.40,.42,1.58)); k=V((.40,s.g.y+.02,s.g.z+.01)); s.both(s.arm,q,k); s.both(s.fwd,k,b); s.st.location=(0,.62,1.06+.20*t)
class ShoulderPressM(Machine):
    prim=['front_delts','side_delts']; sec=['triceps']; cam=CAM(40,8,.95,4.9,.05)
    def scene(s,F):
        upright(F,s.sz,-4,.66); fr=FR(); gear.box((0,.46,.75),(.08,.08,1.50),fr); gear.box((0,.46,.03),(.8,.08,.06),fr); gear.cyl((-.46,.46,1.10),(.46,.46,1.10),.025,ST()); s.han=grips(); s.arm=[gear.rod(.021,fr) for _ in(0,1)]; s.fwd=[gear.rod(.017,fr) for _ in(0,1)]
        gear.box((0,.66,.55),(.26,.12,.90),RB(),None,.006); s.st=gear.box((0,.66,1.06),(.27,.13,.10),AC(),None,.006); [gear.cyl((k*.07,.66,.9),(k*.07,.66,1.42),.010,ST()) for k in(1,-1)]
    def pose(s,F,t):
        p=seat(F,s.sz,0,-4); p['clav']=(lerp(0,11,t),0); u=vslerp(nrm(.80,-.30,-.52),nrm(.30,-.08,1),t); f=vslerp(nrm(.04,-.06,1),nrm(-.05,-.04,1),t); fk(F,p,u,f,X,-6); return s.done(F,p)
    def gearpose(s,F,t):
        a,b=s.hold(); s.both(s.han,a,b); q=V((.44,.46,1.10)); k=V((.44,s.g.y+.01,s.g.z)); s.both(s.arm,q,k); s.both(s.fwd,k,b); s.st.location=(0,.66,1.06+.22*t)
class PecDeck(Machine):
    prim=['chest']; sec=['front_delts']; cam=CAM(34,12,.85,4.9,.02); rev=False
    def scene(s,F):
        fr=FR()
        if s.rev: gear.stool(s.sz,0); y=F.front-F.hip.y-.05; gear.box((0,y,s.sz+.40),(.26,.07,.42),PD(),None,.026); gear.box((0,y-.30,.95),(.08,.08,1.90),fr); gear.box((0,y-.16,s.sz+.40),(.06,.24,.06),fr); yy=y-.30
        else: upright(F,s.sz,-4,.66); yy=.42; gear.box((0,yy,.95),(.08,.08,1.90),fr)
        gear.box((0,yy,.03),(.8,.08,.06),fr); gear.box((0,yy,1.88),(.62,.08,.07),fr); s.yy=yy; s.top=[gear.rod(.022,fr) for _ in(0,1)]; s.dn=[gear.rod(.018,fr) for _ in(0,1)]; s.han=grips()
        for k in(1,-1): gear.box((k*.26,(yy)/2 if not s.rev else yy/2,1.88),(.06,abs(yy)+.08,.06),fr)
        sg=1 if not s.rev else -1; gear.box((0,yy+sg*.18,.55),(.26,.12,.90),RB(),None,.006); s.st=gear.box((0,yy+sg*.18,1.06),(.27,.13,.10),AC(),None,.006); s.sy=yy+sg*.18; [gear.cyl((k*.07,s.sy,.9),(k*.07,s.sy,1.42),.010,ST()) for k in(1,-1)]
    def pose(s,F,t):
        p=seat(F,s.sz,0,-4 if not s.rev else 5,x=.15 if not s.rev else .20); q=t if not s.rev else 1-t; p['clav']=(0,lerp(-8,8,q)); a=math.radians(lerp(-6 if not s.rev else 4,78,q)); b=a+math.radians(20); fk(F,p,V((math.cos(a),-math.sin(a),-.12)),V((math.cos(b),-math.sin(b),-.02)),-Z); return s.done(F,p)
    def gearpose(s,F,t):
        a=s.g+Z*.10; b=s.g-Z*.07; s.both(s.han,s.g+Z*.06,b); c=V((s.g.x,s.g.y,1.80)); s.both(s.dn,a-Z*.05,c); s.both(s.top,c,V((.26,0,1.84))); s.st.location=(0,s.sy,1.06+.20*t)
class RevFly(PecDeck): rev=True; prim=['rear_delts']; sec=['mid_back']; cam=CAM(142,16,.85,5.0,-.05)
class LegPress(Machine):
    prim=['quads','glutes']; sec=['hamstrings']; cam=CAM(80,8,.72,5.4,-.38); lift='up'; K0,K1=172,78; pitch=0; fx=.15
    def scene(s,F):
        fr=FR(); s.v=V((0,-math.cos(math.radians(42)),math.sin(math.radians(42)))); s.H=V((0,.22,.34)); s.R=rot(X,-48); R=s.R; dep=max(F.but-F.hip.y,F.back-F.hip.y)
        u=R@Z; n=R@-Y; gear.box(s.H+u*.38-n*(dep+.045),(.36,.08,.86),PD(),None,.026,R); gear.box(s.H+V((0,-.06,-.135)),(.38,.36,.07),PD(),None,.024,rot(X,-14))
        gear.box((0,-.35,.03),(.80,1.95,.06),fr); gear.box(s.H+u*.45-n*(dep+.11)-V((0,0,.10)),(.07,.07,.62),fr,None,.01,rot(X,22))
        s.plate=gear.box((0,0,0),(.60,.46,.04),RB(),None,.010); s.v3=s.v
        a=s.H+s.v*.42; L=1.02
        for k in(1,-1): o=V((k*.36,0,-.10)); gear.stretch(gear.rod(.02,ST()),a+o,a+o+s.v*L); e=a+o+s.v*L; gear.box((e.x,e.y,e.z/2),(.06,.06,e.z),fr); b=a+o; gear.box((b.x,b.y,b.z/2),(.06,.06,b.z),fr)
        s.axle=gear.rod(.022,ST()); s.pl=[gear.rod(.20,RB(),96) for _ in(0,1)]; s.han=grips()
    def pose(s,F,t):
        K=lerp(s.K0,s.K1,t); d=math.sqrt(F.thigh**2+F.shin**2-2*F.thigh*F.shin*math.cos(math.radians(K))); x=s.fx; fR=rot(X,-132+s.pitch); hip=s.H+V((F.hip.x,0,0)); A=s.H+s.v*math.sqrt(d*d-(x-F.hip.x)**2)+V((x,0,0))
        p=dict(pelvis=s.H,pelvisR=s.R,chestR=s.R,headR=rot(X,-30),ankle=A,footR=fR@rot(Z,8),knee=V((.18,.6,1)),clav=(0,0)); w=s.H+V((.27,-.03,-.03)); p.update(grip=w,hl=V((0,.67,.74)).cross(X)*0+V((0,.85,-.53)),hd=nrm(.05,-.45,-.9),elbow=V((.5,.8,-.2)),r=.016,curl=FLAT)
        s.A=A; s.foot=fR; s.sole=A+s.v*(F.ankle.z+.004); return s.done(F,p)
    def gearpose(s,F,t):
        c=V((0,s.sole.y,s.sole.z))+(s.foot@-Y)*.07+s.v*.02; s.plate.matrix_world=Matrix.Translation(c)@rot(X,-132+180).to_4x4(); ax=c+s.v*.10-V((0,0,0)); gear.stretch(s.axle,ax-X*.50,ax+X*.50); [gear.stretch(s.pl[i],ax+X*k*.42,ax+X*k*.48) for i,k in((0,1),(1,-1))]; a,b=s.hold(); s.both(s.han,a,b)
class CalfPress(LegPress):
    prim=['calves']; sec=[]; lift='first'
    def pose(s,F,t):
        s.pitch=lerp(-14,30,t); s.K0=s.K1=168; D=None; x=.13; fR=rot(X,-132+s.pitch); B=s.H+s.v*(F.thigh+F.shin)*1.02+V((x,0,0))+rot(X,-132)@V((0,-.10,0))
        A=B+fR@(F.ankle-F.ball)*1.0; A.x=x; p=dict(pelvis=s.H,pelvisR=s.R,chestR=s.R,headR=rot(X,-30),ankle=A,footR=fR,toeR=rot(X,-132),knee=V((.10,.6,1)),clav=(0,0)); s.B=B
        p.update(grip=s.H+V((.27,-.03,-.03)),hl=V((0,.85,-.53)),hd=nrm(.05,-.45,-.9),elbow=V((.5,.8,-.2)),r=.016,curl=FLAT); s.foot=rot(X,-132); s.sole=B+s.v*(F.ball.z+.004)-(s.foot@-Y)*.11; D=s.done(F,p); s.check['legres']=1000*F.legres; return D
    def gearpose(s,F,t):
        LegPress.gearpose(s,F,t); 
class HackSquat(Machine):
    prim=['quads','glutes']; sec=['hamstrings']; cam=CAM(64,8,.88,5.2,.02); lift='up'
    def scene(s,F):
        fr=FR(); s.tl=30; s.R=rot(X,-s.tl); s.u=s.R@Z; s.n=s.R@-Y; dep=max(F.but-F.hip.y,F.back-F.hip.y); s.dep=dep; s.fp=rot(X,-22); s.A=V((.18,-.42,.24)); 
        gear.box((0,-.50,.155),(.70,.44,.03),RB(),None,.008,s.fp); gear.box((0,-.52,.07),(.6,.36,.12),fr)
        s.pad=gear.box((0,0,0),(.36,.08,.80),PD(),None,.026); s.sh=[gear.box((0,0,0),(.10,.20,.07),PD(),None,.022) for _ in(0,1)]; s.han=grips(); s.con=[gear.rod(.016,fr) for _ in(0,1)]
        s.base=V((0,-.10,.40)); b=s.base-s.n*(dep+.11)
        for k in(1,-1): gear.stretch(gear.rod(.022,ST()),b+X*k*.30-s.u*.30,b+X*k*.30+s.u*1.45)
        e=b+s.u*1.45; gear.box((0,e.y,e.z/2),(.07,.07,e.z),fr); gear.box((0,e.y,e.z),(.70,.06,.06),fr); gear.box((0,(e.y-.5)/2,.03),(.08,abs(e.y)+.7,.06),fr); s.axl=gear.rod(.02,ST()); s.pl=[gear.rod(.19,RB(),96) for _ in(0,1)]
    def pose(s,F,t):
        K=lerp(170,74,t); fR=s.fp@rot(Z,10); d=math.sqrt(F.thigh**2+F.shin**2-2*F.thigh*F.shin*math.cos(math.radians(K))); a,b=-.2,1.4
        for _ in range(22):
            m=(a+b)/2; H=s.base+s.u*m; q=(H+V((F.hip.x,0,0))-s.A).length
            if q<d: a=m
            else: b=m
        p=dict(pelvis=H,pelvisR=s.R,chestR=s.R,headR=rot(X,-16),ankle=s.A,footR=fR,knee=V((.22,-1,.6)),clav=(0,0)); S=shoulder(F,p); s.S=S; g=S+s.n*.13+V((.045,0,.075)); p.update(grip=g,hl=rot(X,-s.tl)@V((0,-1,0)),hd=s.u,elbow=V((.5,-.5,-1)),r=.016,curl=FLAT); s.H=H; return s.done(F,p)
    def gearpose(s,F,t):
        s.pad.matrix_world=Matrix.Translation(s.H+s.u*.36-s.n*(s.dep+.045))@s.R.to_4x4(); q=s.S+s.u*.105-X*.045
        for i,k in((0,1),(1,-1)): c=V((k*q.x,q.y,q.z)); s.sh[i].matrix_world=Matrix.Translation(c)@s.R.to_4x4()
        a,b=s.hold(); s.both(s.han,a,b); s.both(s.con,b,q+s.n*.06); c=s.H+s.u*.30-s.n*(s.dep+.13); gear.stretch(s.axl,c-X*.52,c+X*.52); [gear.stretch(s.pl[i],c+X*k*.42,c+X*k*.48) for i,k in((0,1),(1,-1))]
class LegExt(Machine):
    prim=['quads']; sec=[]; cam=CAM(62,8,.66,4.4,-.18); lo,hi=-12,84; back=False   # shin angle from straight down
    def scene(s,F):
        s.sz=.52; z=s.sz; gear.box((0,-.09,z-.035),(.40,.50,.07),PD(),None,.024); y=F.back-F.hip.y+.03; gear.box((0,y+.03,z+.38),(.32,.07,.66),PD(),None,.026,rot(X,-10)); fr=FR(); gear.box((0,.05,(z-.07)/2),(.08,.08,z-.07),fr); gear.box((0,.02,.03),(.10,.95,.06),fr); gear.box((0,.42,.03),(.62,.08,.06),fr); gear.box((0,-.38,.03),(.62,.08,.06),fr); gear.stretch(gear.rod(.022,fr),(0,.12,z-.06),(0,y+.12,z+.30))
        gear.box((0,.50,.42),(.26,.12,.72),RB(),None,.006); s.st=gear.box((0,.50,.84),(.27,.13,.10),AC(),None,.006); [gear.cyl((k*.07,.50,.7),(k*.07,.50,1.12),.010,ST()) for k in(1,-1)]
        s.lev=[gear.rod(.018,fr) for _ in(0,1)]; s.rol=gear.rod(.048,PD(),64); s.han=grips(); s.ex=[gear.rod(.012,fr) for _ in(0,1)]
        if s.back: s.tp=gear.cyl((-.24,-F.thigh*.66,z+.235),(.24,-F.thigh*.66,z+.235),.05,PD(),None,.01); gear.stretch(gear.rod(.016,fr),(.27,-F.thigh*.66,z+.235),(.27,-.2,z-.06)); gear.stretch(gear.rod(.016,fr),(-.27,-F.thigh*.66,z+.235),(-.27,-.2,z-.06)); gear.cyl((-.27,-F.thigh*.66,z+.235),(.27,-F.thigh*.66,z+.235),.014,fr)
    def pose(s,F,t):
        H=V((0,.0,s.sz+.095)); x=.13; hip=H+V((F.hip.x,0,0)); kn=hip+V((x-F.hip.x,-math.sqrt(F.thigh**2-.012**2-(x-F.hip.x)**2),.012)); a=lerp(s.lo,s.hi,t); d=sag(a); A=kn+d*F.shin*.999; p=dict(pelvis=H,pelvisR=rot(X,-9),chestR=rot(X,-9),headR=rot(X,-3),ankle=A,footR=rot(X,-a-(6 if not s.back else 4)),knee=V((0,-.5,1)) if a<60 else V((0,.25,1)),clav=(-2,0))
        p.update(grip=V((.255,.02,s.sz+.030)),hl=Y,hd=nrm(.05,.05,-1),elbow=V((.5,.9,0)),r=.016,curl=FLAT); s.kn=kn; s.A=A; s.d=d; s.fr=V((0,-math.cos(math.radians(a)),math.sin(math.radians(a)))); D=s.done(F,p); s.check['shin']=a; return D
    def gearpose(s,F,t):
        r=s.A-s.d*.055+(s.fr*.092 if not s.back else -s.fr*.108); c=V((0,r.y,r.z)); gear.stretch(s.rol,c-X*.21,c+X*.21); e=c+X*.235; k=V((.235,s.kn.y,s.kn.z-.02)); s.both(s.lev,k,e); s.both(s.ex,c+X*.20,e); a,b=s.hold(); s.both(s.han,a,b); s.st.location=(0,.50,.84+.18*t)
class SeatedLegCurl(LegExt): back=True; lo,hi=76,-24; prim=['hamstrings']; sec=['calves']; cam=CAM(74,6,.62,4.4,-.22)
class LyingLegCurl(Machine):
    prim=['hamstrings']; sec=['calves']; cam=CAM(118,16,.62,4.7,.10)
    def scene(s,F):
        s.pz=z=.62; fr=FR(); gear.box((0,-.24,z-.04),(.40,.80,.08),PD(),None,.026); gear.box((0,.28,z-.05),(.40,.30,.08),PD(),None,.026,rot(X,-8)); [gear.box((0,y,(z-.08)/2),(.08,.08,z-.08),fr) for y in(-.42,.22)]; gear.box((0,-.05,.03),(.10,1.35,.06),fr); [gear.box((0,y,.03),(.62,.08,.06),fr) for y in(-.62,.52)]
        s.lev=[gear.rod(.018,fr) for _ in(0,1)]; s.rol=gear.rod(.048,PD(),64); s.han=grips(); s.hb=[gear.rod(.014,fr) for _ in(0,1)]
    def pose(s,F,t):
        dep=max(-F.front+F.hip.y,F.hip.y+.128 if F.sh.z>1.36 else .108)*.93; H=V((0,.02,s.pz+dep)); x=.11; kn=H+V((x,F.thigh*.999,-.012)); a=math.radians(lerp(4,118,t)); d=V((0,math.cos(a),math.sin(a))); A=kn+d*F.shin*.999
        p=dict(pelvis=H,pelvisR=rot(X,90),chestR=rot(X,88),headR=rot(X,70),ankle=A,footR=rot(X,90+math.degrees(a)+8),knee=V((0,0,-1)) if a<1.4 else V((0,1,-.6)),clav=(6,6)); g=V((.255,-.58,s.pz-.13)); p.update(grip=g,hl=Y*0+V((.0,.9,.45)),hd=nrm(-.1,-.35,-.9),elbow=V((1,.1,-.45)),r=.016,curl=FLAT); s.kn=kn; s.A=A; s.d=d; s.nn=V((0,-math.sin(a),math.cos(a))); return s.done(F,p)
    def gearpose(s,F,t):
        r=s.A-s.d*.06+s.nn*.10; c=V((0,r.y,r.z)); gear.stretch(s.rol,c-X*.20,c+X*.20); e=c+X*.225; s.both(s.lev,V((.225,s.kn.y,s.kn.z-.02)),e); s.both(s.lev,V((.225,s.kn.y,s.kn.z-.02)),e); a,b=s.hold(); s.both(s.han,a,b); s.both(s.hb,s.g,V((.12,-.50,s.pz-.09)))
class StandCalf(Machine):
    """on the balls of the feet on a block, heels from below it to high"""
    prim=['calves']; sec=[]; cam=CAM(128,6,.92,4.9,.02); block=.12; pads=True; lo,hi=-16,40
    def scene(s,F):
        fr=FR(); y=F.ball.y
        if s.block: gear.box((0,y-.07,s.block/2),(.56,.24,s.block),RB() if s.pads else PD(),None,.012)
        if s.pads: gear.box((0,-.62,1.0),(.10,.10,2.0),fr); gear.box((0,-.36,.03),(.10,.62,.06),fr); gear.box((0,-.62,.03),(.70,.08,.06),fr); s.pd=[gear.box((0,0,0),(.11,.24,.08),PD(),None,.026) for _ in(0,1)]; s.lv=[gear.rod(.022,fr) for _ in(0,1)]; s.han=grips(); s.hc=[gear.rod(.014,fr) for _ in(0,1)]
    def pose(s,F,t):
        a=lerp(s.lo,s.hi,t); B=V((.10,F.ball.y,s.block+F.ball.z)); fR=rot(X,a); A=B+fR@(F.ankle-F.ball); L=(F.thigh+F.shin)*.997; H=V((0,F.ankle.y-.045,0)); H.z=A.z+math.sqrt(L*L-(A.y-H.y)**2-(A.x-F.hip.x)**2)
        p=dict(pelvis=H,pelvisR=rot(X,1),chestR=rot(X,1),headR=rot(X,0),ankle=A,footR=fR,toeR=Matrix.Identity(3),knee=-Y,clav=(0,0)); S=shoulder(F,p); s.S=S
        if s.pads: p.update(grip=S+V((.045,-.21,.01)),hl=nrm(0,-.3,-1).cross(X)*0+nrm(0,-.35,-.9),hd=nrm(-.05,-.75,.6),elbow=V((.55,-.35,-1)),r=.016,curl=FLAT)
        else: s.arms(F,p)
        D=s.done(F,p); s.check['heel']=a; return D
    def arms(s,F,p): idle(F,p)
    def gearpose(s,F,t):
        if not s.pads: return
        q=s.S+V((-.035,-.01,.105))
        for i,k in((0,1),(1,-1)): s.pd[i].location=(k*q.x,q.y,q.z)
        s.both(s.lv,q+V((0,-.10,.0)),V((.05,-.62,1.36))); a,b=s.hold(); s.both(s.han,a,b); s.both(s.hc,a,V((q.x+.02,q.y-.12,q.z)))
class BodyCalf(StandCalf): pads=False; block=.0; lo=0; hi=42; cam=CAM(122,6,.88,4.4,0)
class DBCalf(StandCalf):
    pads=False; block=.10; cam=CAM(126,6,.92,4.5,0)
    def scene(s,F): StandCalf.scene(s,F); s.db=[gear.dumbbell(),gear.dumbbell()]
    def arms(s,F,p): fk(F,p,V((.17,.02,-1)),V((.05,-.04,-1)),Y)
    def gearpose(s,F,t): q=s.g-s.ax*.014; gear.along(s.db[0],q,s.ax); gear.along(s.db[1],mirror(q),mirror(s.ax))
class SeatCalf(Machine):
    prim=['calves']; sec=[]; cam=CAM(100,8,.58,4.2,-.20)
    def scene(s,F):
        s.sz=.50; gear.stool(s.sz,.02); fr=FR(); s.by=-F.thigh*.97-.06; gear.box((0,s.by-.06,.07),(.52,.18,.14),RB(),None,.012); gear.box((0,-.30,.03),(.08,.75,.06),fr); s.pd=gear.rod(.055,PD(),64); s.lv=gear.rod(.024,fr); s.pl=gear.rod(.15,RB(),96); s.han=grips(); s.p2=gear.box((0,s.by-.40,.36),(.08,.08,.72),fr); gear.box((0,s.by-.24,.03),(.08,.42,.06),fr); gear.box((0,s.by-.40,.03),(.5,.08,.06),fr)
    def pose(s,F,t):
        a=lerp(-16,30,t); B=V((.12,s.by,.14+F.ball.z)); fR=rot(X,a); A=B+fR@(F.ankle-F.ball); H=V((0,.02,s.sz+.095)); p=dict(pelvis=H,pelvisR=rot(X,4),chestR=rot(X,4),headR=rot(X,2),ankle=A,footR=fR,toeR=Matrix.Identity(3),knee=V((.02,-.6,1)),clav=(0,3)); F.solve(dict(p,wrist=V((.3,0,.8)),hd=-Z,hl=X,elbow=Y)); k=F.kneep.copy(); s.k=k
        g=V((.10,k.y+.02,k.z+.165)); p.update(grip=g,hl=X,hd=nrm(0,-.95,-.25),elbow=V((.6,.4,-.8)),r=.016,curl=FLAT); return s.done(F,p)
    def gearpose(s,F,t):
        c=V((0,s.k.y+.05,s.k.z+.098)); gear.stretch(s.pd,c-X*.21,c+X*.21); a,b=s.hold(); s.both(s.han,a,b); q=V((0,s.g.y,s.g.z)); gear.stretch(s.lv,c,V((0,s.by-.40,.70))); m=c.lerp(V((0,s.by-.40,.70)),.52)+V((0,0,.05)); gear.stretch(s.pl,m-X*.03,m+X*.03)
class HipMachine(Machine):
    prim=['abductors','glutes']; sec=[]; cam=CAM(66,24,.70,4.3,-.15); a0,a1=5,34; out=True
    def scene(s,F): upright(F,s.sz,-12,.62); s.pd=[gear.box((0,0,0),(.05,.20,.17),PD(),None,.02) for _ in(0,1)]; s.lv=[gear.rod(.018,FR()) for _ in(0,1)]; s.han=grips(); s.ft=[gear.rod(.02,RB()) for _ in(0,1)]; s.fl=[gear.rod(.016,FR()) for _ in(0,1)]
    def pose(s,F,t):
        a=math.radians(lerp(s.a0,s.a1,t)); H=V((0,0,s.sz+.095)); d=V((math.sin(a),-math.cos(a),0)); hip=H+V((F.hip.x,0,0)); kn=hip+d*F.thigh*.999; A=kn+V((d.x*.04,d.y*.04,-1)).normalized()*F.shin*.999; p=dict(pelvis=H,pelvisR=rot(X,-10),chestR=rot(X,-10),headR=rot(X,-3),ankle=A,footR=rot(Z,math.degrees(a)),knee=d+Z*.6,clav=(-2,0)); p.update(grip=V((.255,.03,s.sz+.030)),hl=Y,hd=nrm(.05,.05,-1),elbow=V((.5,.9,0)),r=.016,curl=FLAT); s.kn=kn; s.dd=d; s.A=A; s.deg=math.degrees(a); return s.done(F,p)
    def gearpose(s,F,t):
        o=rot(Z,s.deg)@X*(.098 if s.out else -.098); c=s.kn-s.dd*.05+o
        for i,k in((0,1),(1,-1)): s.pd[i].matrix_world=Matrix.Translation(V((k*c.x,c.y,c.z)))@rot(Z,k*s.deg).to_4x4()
        s.both(s.lv,c+o*.2-Z*.05,V((.10,-.02,s.sz-.10))); a,b=s.hold(); s.both(s.han,a,b); f=s.A+s.dd*.03-Z*(F.ankle.z+.018); r=rot(Z,s.deg)@X; s.both(s.ft,f-r*.07,f+r*.07); s.both(s.fl,f,V((.08,-.04,s.sz-.14)))
class HipIn(HipMachine): prim=['adductors']; a0,a1=36,6; out=False; cam=CAM(16,18,.70,4.3,-.15)
class Preacher(Machine):
    prim=['biceps']; sec=['forearms']; cam=CAM(56,10,.80,4.4,-.10); tilt=48
    def scene(s,F):
        gear.stool(s.sz,.02); fr=FR(); p=seat(F,s.sz,0,8); p['clav']=(2,10); S=shoulder(F,p); s.u=sag(90-s.tilt,.0); s.n=V((0,-math.sin(math.radians(s.tilt)),math.cos(math.radians(s.tilt)))); m=S+s.u*F.ua*.72-s.n*.082; gear.box((0,m.y,m.z),(.56,.07,.34),PD(),None,.024,rot(X,-(90-s.tilt))); gear.box((0,m.y-.05,(m.z-.05)/2),(.08,.08,m.z-.05),fr); gear.box((0,m.y-.05,.03),(.5,.08,.06),fr); gear.box((0,m.y/2-.02,.03),(.07,abs(m.y)+.1,.06),fr); s.bar=gear.ezbar()
    def pose(s,F,t):
        p=seat(F,s.sz,0,8); p['clav']=(2,10); S=shoulder(F,p); e=S+V((-.04,s.u.y,s.u.z)).normalized()*F.ua; a=lerp(90-s.tilt+8,146,t); r=math.radians(a); R=F.fa*.985+F.handlen*.84; g=V((.135,e.y-math.sin(r)*R,e.z-math.cos(r)*R)); bar(F,p,g,-X,e-S,0,sag(a)); D=F.solve(p); pn=D['wrist.L'].to_3x3()@F.hn; p['hl']=(-X-pn*gear.EZS).normalized(); D=s.done(F,p); s.bn=D['wrist.L'].to_3x3()@F.hn; return D
    def gearpose(s,F,t): n=V((0,s.bn.y,s.bn.z)).normalized(); s.bar.matrix_world=Matrix.Translation((0,s.g.y,s.g.z))@Matrix((X,n.cross(X),n)).transposed().to_4x4()
# ================================================= body weight
class PullUp(Bare):
    prim=['lats']; sec=['biceps','mid_back']; cam=CAM(140,4,1.36,6.3,.0); lift='first'; gx=.17; l=X; pole=(.8,.25,-1); bz=2.32; top=.075; y0=.02
    def scene(s,F):
        measure(F); gear.cyl((-.72,0,s.bz),(.72,0,s.bz),.016,ST()); [(gear.box((k*.74,0,s.bz/2),(.07,.07,s.bz+.06),FR()),gear.box((k*.74,0,.03),(.08,.70,.06),FR())) for k in(1,-1)]
    def legs(s,F,p,t): k=p['pelvis']+V((.10,-F.thigh*.30,-F.thigh*.95)); p.update(ankle=k+V((-.02,F.shin*.72,-F.shin*.68)),footR=rot(X,62),knee=V((.02,-1,-.2)))
    def pose(s,F,t):
        ln=lerp(-3,-12,t); p=dict(pelvis=V((0,0,1.2)),pelvisR=rot(X,ln*.5),chestR=rot(X,ln),headR=rot(X,ln*.2-4),clav=(lerp(16,-2,t),lerp(0,-6,t))); s.legs(F,p,t); S=shoulder(F,p); gx=F.sh.x+s.gx; L=reach(F)*.985; z0=math.sqrt(L*L-s.gx**2-s.y0**2); z1=s.top
        want=V((0,lerp(s.y0,.135,t),s.bz-lerp(z0,z1,t))); d=V((0,want.y-S.y,want.z-S.z)); p['pelvis']+=d; s.legs(F,p,t); bar(F,p,(gx,0,s.bz),s.l,V(s.pole),0); return s.done(F,p)
class ChinUp(PullUp): top=.15; gx=-.02; l=-X; pole=(.2,-.35,-1); sec=['mid_back']; prim=['lats','biceps']
class HangLegRaise(PullUp):
    prim=['abs']; sec=['obliques','quads']; cam=CAM(58,4,1.42,6.0,-.12); knee=False; gx=.06; amax=92; curlup=-22
    def pose(s,F,t):
        p=dict(pelvis=V((0,0,1.2)),pelvisR=rot(X,lerp(0,s.curlup,t)),chestR=rot(X,lerp(0,-3,t)),headR=rot(X,4),clav=(14,0)); a=lerp(4,s.amax,t); H=p['pelvis']
        def legs():
            H=p['pelvis']+V((.085,0,0)); 
            if s.knee: k=H+sag(a)*F.thigh*.999; f=sag(lerp(-4,8,t)); p.update(ankle=k+f*F.shin*.999,footR=rot(X,lerp(40,18,t)),knee=V((0,-1,.8*t)))
            else: k=H+sag(a)*F.thigh*.999; p.update(ankle=k+sag(a-5)*F.shin*.998,footR=rot(X,-a+28),knee=V((0,-math.cos(math.radians(a)),math.sin(math.radians(a)))))
        legs(); S=shoulder(F,p); gx=F.sh.x+s.gx; L=reach(F)*.985; want=V((0,.05,s.bz-math.sqrt(L*L-s.gx**2-.05**2))); p['pelvis']+=V((0,want.y-S.y,want.z-S.z)); legs(); bar(F,p,(gx,0,s.bz),X,V((.6,.6,-.5)),0); return s.done(F,p)
class HangKneeRaise(HangLegRaise): knee=True; sec=['obliques']
class Dips(Bare):
    prim=['triceps','chest']; sec=['front_delts']; cam=CAM(48,7,1.10,5.2,.02); lift='up'; bz=1.18; lean=(6,20)
    def scene(s,F):
        measure(F); x=s.gx=F.sh.x+.075
        for k in(1,-1): gear.cyl((k*x,-.42,s.bz),(k*x,.42,s.bz),.019,ST()); [gear.box((k*x,y,s.bz/2-.01),(.06,.06,s.bz-.03),FR()) for y in(-.38,.38)]; gear.box((k*x,0,.03),(.07,1.0,.06),FR())
        gear.box((0,.38,.03),(2*x,.07,.06),FR())
    def pose(s,F,t):
        ln=lerp(*s.lean,t); p=dict(pelvis=V((0,0,1.2)),pelvisR=rot(X,ln*.7),chestR=rot(X,ln),headR=rot(X,ln*.4),clav=(lerp(-4,4,t),lerp(0,4,t))); S0=shoulder(F,dict(p,ankle=V((.1,.1,.4)),footR=rot(X,30),knee=-Y)); g=V((s.gx,0,s.bz))
        def legs(): k=p['pelvis']+V((.10,-F.thigh*.10,-F.thigh*.985)); p.update(ankle=k+V((-.03,F.shin*.86,-F.shin*.48)),footR=rot(X,68),knee=V((.02,-1,-.2)))
        want=lerp(168,84,t); a,b=.15,F.arm+.1; y=lerp(-.02,-.085,t); p0=p['pelvis'].copy(); l=Y
        for _ in range(16):
            m=(a+b)/2; p['pelvis']=p0+V((0,y-S0.y,s.bz+m-S0.z)); legs(); p.update(grip=g,hl=l,elbow=V((.30,1,.15)),curl=FLAT,r=.019,hd=nrm(0,-.25,-1)); F.solve(p)
            if ang(F.shp,F.elp,F.wrp)<want: a=m
            else: b=m
        return s.done(F,p)
class BenchDip(Bare):
    prim=['triceps']; sec=['front_delts','chest']; cam=CAM(62,9,.55,4.5,-.22); lift='up'
    def scene(s,F):
        measure(F); s.z=z=.44; gear.box((0,.12,z-.035),(1.05,.30,.07),PD(),None,.022); [(gear.box((k*.38,.12,(z-.07)/2),(.06,.06,z-.07),FR()),gear.box((k*.38,.12,.02),(.06,.36,.04),FR())) for k in(1,-1)]
    def pose(s,F,t):
        w=V((F.sh.x+.03,.035,s.z+.030)); want=lerp(168,88,t); a,b=.05,F.arm+.12; ln=lerp(3,-2,t); p=dict(pelvis=V((0,-.10,.6)),pelvisR=rot(X,ln-3),chestR=rot(X,ln),headR=rot(X,ln),clav=(lerp(-2,5.5,t),-4),ankle=V((.11,-.14-F.thigh-F.shin*.36,F.ankle.z+.02)),footR=rot(X,-24),knee=V((.03,-.2,1))); S0=shoulder(F,p); y=lerp(-.045,-.075,t); p0=p['pelvis'].copy()
        for _ in range(16):
            m=(a+b)/2; p['pelvis']=p0+V((0,y-S0.y,s.z+m-S0.z)); p.update(wrist=w,hd=nrm(.10,-1,-.55),hl=X,elbow=V((.22,1,.1)),curl=(30,30,20),thumb=((.62,-.78,.05),(.72,-.68,.08),(.85,-.5,.05))); F.solve(p)
            if ang(F.shp,F.elp,F.wrp)<want: a=m
            else: b=m
        D=s.done(F,p); s.check['leg_mm']=1000*F.legres; return D
class InvertedRow(Bare):
    prim=['mid_back','lats']; sec=['biceps','rear_delts']; cam=CAM(118,8,.62,5.2,-.10); lift='first'; bz=1.02
    def scene(s,F):
        measure(F); s.by=.0; gear.cyl((-.62,0,s.bz),(.62,0,s.bz),.016,ST()); [(gear.box((k*.64,0,s.bz/2),(.07,.07,s.bz+.05),FR()),gear.box((k*.64,0,.03),(.08,.70,.06),FR())) for k in(1,-1)]
    def pose(s,F,t):
        gx=F.sh.x+.11; L=reach(F)*.985; heel=V((.09,0,.030)); 
        def body(b,y):
            u=V((0,math.cos(b),math.sin(b))); R=rot(X,-(90-math.degrees(b))); A=V((.09,y,.052)); H=A+u*(F.thigh+F.shin)*.997; return dict(pelvis=V((0,H.y,H.z)),pelvisR=R,chestR=R,headR=rot(X,-(90-math.degrees(b))+10),ankle=A,footR=rot(X,-(90-math.degrees(b))+4),knee=R@-Y,clav=(0,lerp(8,-10,t)))
        if not hasattr(s,'fy'):
            s.fy=0
            q=body(math.radians(26),0); S=shoulder(F,q); s.fy=-(F.chest@V((0,F.front,F.sh.z-.14))).y
        dz=lerp(math.sqrt(L*L-.11**2),.0,t); a,b=math.radians(2),math.radians(50)
        for _ in range(18):
            m=(a+b)/2; p=body(m,s.fy); S=shoulder(F,p); c=F.chest@V((0,F.front-.020,F.sh.z-.14)); v=lerp(s.bz-S.z-math.sqrt(max(0,L*L-.11**2-(S.y)**2)),s.bz-c.z,t) if t>0 else s.bz-S.z-math.sqrt(max(0,L*L-.11**2-(S.y)**2))
            if v>0: a=m
            else: b=m
        bar(F,p,(gx,0,s.bz),X,V((.65,.0,-1))+p['chestR']@V((0,0,-.5)),0); return s.done(F,p)
class PushVar(PushUp):
    dx=.085; hz=0; tz=0; fl=(.75,.75,.25); cam=PushUp.cam
    def setup(s,F):
        gear.mat_floor(); s.hand=None
        if s.hz: s.box(s.hz,-.60)
        if s.tz: s.box(s.tz,.93)
    def box(s,z,y):
        gear.box((0,y,z-.035),(.80,.30,.07),PD(),None,.022); [(gear.box((k*.30,y,(z-.07)/2),(.06,.06,z-.07),FR()),gear.box((k*.30,y,.02),(.06,.36,.04),FR())) for k in(1,-1)]
    def arm(s,F): d=PushUp.arm(s,F); d['wrist']=V((F.sh.x+s.dx,-.5,.034+s.hz)); d['elbow']=V(s.fl); return d
    bh=.155; toey=.84
    def lev(s,F,z,x):
        lo,hi=-35,60
        for _ in range(22):
            b=(lo+hi)/2; p=prone(F,b,s.toey,66 if not s.tz else 75); 
            for k in('pelvis','ankle'): p[k].z+=s.tz
            p.update(x); F.solve(p)
            if F.shp.z<z: lo=b
            else: hi=b
        return p,b
    def pose(s,F,t):
        L=F.ua+F.fa; top=.034+s.hz+math.sqrt((L*.965)**2-max(0,s.dx-.05)**2); bot=s.hz+s.bh*F.sh.z
        if s.hand is None:
            q,b=s.lev(F,lerp(top,bot,.6),s.arm(F)); s.hand=F.shp.y+.065 if not s.hz else -.52
            if s.hz: s.toey+=(-.52)-(F.shp.y+.065)
        x=s.arm(F); x['wrist'].y=s.hand; p,b=s.lev(F,lerp(top,bot,t),x); D=F.solve(p); v=F.elp-F.shp
        s.check=dict(body_angle=b,elbow_deg=ang(F.shp,F.elp,F.wrp),flare=math.degrees(math.atan2(v.x,v.y))); return D
class InclinePush(PushVar): hz=.40; cam=CAM(58,11,.42,4.9,.02)
class DeclinePush(PushVar): tz=.40; cam=CAM(58,11,.40,4.9,.08); prim=['chest','front_delts']; sec=['triceps','abs']
class ClosePush(PushVar): dx=-.075; fl=(.25,1,.3); prim=['triceps']; sec=['chest','front_delts']
class WidePush(PushVar): dx=.24; fl=(1,.35,.25); prim=['chest']; sec=['triceps','front_delts']
def onfloor(F,y=.05,knee=58,x=.14,z=0):
    p=supine(F,z,0,y,x); p['ankle']=V((x,p['pelvis'].y-math.sqrt(F.thigh**2+F.shin**2-2*F.thigh*F.shin*math.cos(math.radians(knee)))*.99,F.ankle.z+z)); p['knee']=V((.03,-.2,1)); p['toeR']=p['footR']=rot(Z,4); return p
def nape(F,p):
    """fingertips at the sides of the head, elbows wide"""
    F.solve(dict(p,wrist=V((.3,0,.8)),hd=-Z,hl=X,elbow=Y)); H=F.D['head']; R=H.to_3x3(); w=H@(F.h('head')+V((.150,.012,.035))); p.update(wrist=w,hd=R@nrm(-.50,.62,.50),hl=R@nrm(.25,.68,-.62),elbow=p['chestR']@nrm(1,.05,.12),**REST); return p
class Crunch(Bare):
    floor=-.012; prim=['abs']; sec=['obliques']; cam=CAM(66,12,.24,4.6,.02); lift='first'
    def scene(s,F): gear.mat_floor(); measure(F)
    def pose(s,F,t): p=onfloor(F); p['chestR']=rot(X,-90+34*t); p['pelvisR']=rot(X,-90-4*t); p['headR']=rot(X,-84+42*t); p['clav']=(4,0); nape(F,p); return s.done(F,p)
class SitUp(Crunch):
    cam=CAM(66,10,.34,4.6,-.02)
    def pose(s,F,t):
        p=onfloor(F); y0=p['pelvis']; a=-90+76*t; p['pelvisR']=rot(X,-90+62*t); p['chestR']=rot(X,-90+84*t); p['headR']=rot(X,-84+88*t); p['clav']=(4,0); nape(F,p); return s.done(F,p)
class ReverseCrunch(Crunch):
    cam=CAM(66,12,.30,4.6,.05)
    def pose(s,F,t):
        p=supine(F,0,0,.05,.10); a=lerp(0,38,t); R=rot(X,-90-a); d=p['pelvis'].z; p['pelvis']=p['pelvis']+V((0,.055*t,.115*t)); p['pelvisR']=R; H=p['pelvis']+R@V((F.hip.x,0,0)); th=lerp(92,132,t); u=V((0,-math.cos(math.radians(th)),math.sin(math.radians(th)))); k=H+u*F.thigh*.999; sh=math.radians(lerp(0,38,t)); A=k+V((0,-math.cos(sh),math.sin(sh)))*F.shin*.999; p.update(ankle=A,footR=rot(X,-62-10*t),toeR=rot(X,-62-10*t),knee=V((0,.7,1)),clav=(0,0)); 
        w=V((F.sh.x+.10,.05+.03,.032)); p.update(wrist=w,hd=nrm(.12,-1,0),hl=X,elbow=V((1,.1,.2)),curl=(4,6,4),thumb=((.62,-.78,.05),(.72,-.68,.08),(.85,-.5,.05))); return s.done(F,p)
class LegRaise(Crunch):
    cam=CAM(66,12,.34,4.8,-.10); sec=['quads']
    def pose(s,F,t):
        p=supine(F,0,0,.12,.10); th=math.radians(lerp(6,86,t)); u=V((0,-math.cos(th),math.sin(th))); H=p['pelvis']+V((F.hip.x,0,0)); A=H+u*(F.thigh+F.shin)*.997; p.update(ankle=A,footR=rot(X,-math.degrees(th)+18),toeR=rot(X,-math.degrees(th)+18),knee=V((0,math.sin(th),math.cos(th)))); w=V((F.sh.x+.09,.15,.032)); p.update(wrist=w,hd=nrm(.10,-1,0),hl=X,elbow=V((1,.1,.2)),curl=(4,6,4),thumb=((.62,-.78,.05),(.72,-.68,.08),(.85,-.5,.05))); return s.done(F,p)
class Bridge(Crunch):
    prim=['glutes']; sec=['hamstrings']; cam=CAM(78,9,.30,4.5,-.02); lift='first'
    def pose(s,F,t):
        p=onfloor(F,-.02,62); S0=shoulder(F,p); a=lerp(0,27,t); R=rot(X,-90-a); p['pelvisR']=R; p['chestR']=rot(X,-90-a*.86); p['headR']=rot(X,-84); S=shoulder(F,p); q=S0-S; p['pelvis']+=V((0,q.y,q.z+.006)); s.y=p['pelvis'].y; w=V((F.sh.x+.11,S0.y-F.arm*.93,.032)); p.update(wrist=w,hd=nrm(.06,-1,0),hl=X,elbow=V((1,.1,.2)),curl=(4,6,4),thumb=((.62,-.78,.05),(.72,-.68,.08),(.85,-.5,.05))); return s.done(F,p)
class HipThrust(Bare):
    prim=['glutes']; sec=['hamstrings','quads']; cam=CAM(64,10,.52,5.0,.06); lift='first'
    def scene(s,F):
        measure(F); s.z=z=.40; gear.box((0,.62,z-.035),(1.05,.32,.07),PD(),None,.022); [(gear.box((k*.38,.62,(z-.07)/2),(.06,.06,z-.07),FR()),gear.box((k*.38,.62,.02),(.06,.36,.04),FR())) for k in(1,-1)]; s.bar=gear.barbell(.205); s.rl=gear.cyl((-.17,0,0),(.17,0,0),.042,RB(),s.bar,.006)
    def pose(s,F,t):
        a=lerp(-34,2,t); C=V((0,.50,s.z+.0)); R=rot(X,-90-a); rest=V((0,F.back+.004,F.sh.z-.13)); Pc=C-R@rest+R@F.hipc
        p=dict(pelvis=Pc,pelvisR=R,chestR=R,headR=rot(X,lerp(-52,-72,t)),clav=(0,0)); A=V((.17,.50-(F.sh.z-.13-F.hip.z)-F.thigh*.985+.0,F.ankle.z)); p.update(ankle=A,footR=rot(Z,10),knee=V((.12,-.4,1)))
        b=Pc+R@V((0,-.170 if F.sh.z>1.36 else -.158,.028)); s.b=b; bar(F,p,(.30,b.y,b.z),X,V((.9,.3,-.6)),0,nrm(0,-.8,-.5)); return s.done(F,p)
    def move(s,F,t): s.bar.location=s.b
class BackExt(Bare):
    prim=['lower_back']; sec=['glutes','hamstrings']; cam=CAM(112,7,.84,4.9,-.05); lift='up'
    def scene(s,F):
        measure(F); s.b=b=45; fr=FR(); A=s.A=V((.12,.52,.19)); s.u=u=V((0,-math.cos(math.radians(b)),math.sin(math.radians(b)))); n=V((0,-math.sin(math.radians(b)),-math.cos(math.radians(b)))); H=A+u*(F.thigh+F.shin)*.997; s.H=V((0,H.y,H.z)); s.n=n
        c=s.H-u*.16+n*.155; gear.box(c,(.40,.07,.24),PD(),None,.026,rot(X,90-b)); gear.stretch(gear.rod(.03,fr),c+n*.03,(0,c.y+.12,.05)); r=V((0,A.y,A.z))+u*.07-n*.095; gear.cyl(r-X*.22,r+X*.22,.045,PD(),None,.01); [gear.stretch(gear.rod(.016,fr),r+X*k*.23,(k*.23,A.y+.10,.06)) for k in(1,-1)]; gear.box((0,.20,.03),(.09,1.15,.06),fr); [gear.box((0,y,.03),(.60,.08,.06),fr) for y in(-.34,.70)]; f=V((0,A.y,A.z))-u*.09; gear.box((0,f.y-.045,f.z-.045),(.50,.22,.03),RB(),None,.006,rot(X,90-b))
    def pose(s,F,t):
        a=lerp(0,74,t); base=90-s.b; R=rot(X,base+a); p=dict(pelvis=s.H,pelvisR=rot(X,base+a*.72),chestR=R,headR=rot(X,base+a-8),ankle=s.A,footR=rot(X,base),knee=rot(X,base)@-Y,clav=(0,10)); C=F.solve(dict(p,wrist=V((.3,0,.8)),hd=-Z,hl=X,elbow=Y)); w=F.chest@V((-.045,F.front-.045,F.sh.z-.10)); p.update(wrist=F.chest@V((.030,F.front-.040,F.sh.z-.125)),hd=R@nrm(-.85,.05,.55),hl=R@nrm(-.5,-.1,-.85),elbow=R@V((.55,-.25,-1)),curl=(10,14,8),thumb=((.75,-.45,.1),(.85,-.3,.1),(.95,-.1,.05))); return s.done(F,p)
class OneArmRow(Bare):
    """left arm rows; the right knee and hand rest on a flat bench"""
    prim=['lats','mid_back']; sec=['biceps','rear_delts']; cam=CAM(112,15,.72,4.7,-.10); lift='first'
    def long(s,F): return F.sh.z>1.36
    def scene(s,F):
        measure(F); s.z=.42 if s.long(F) else .385; s.db=gear.dumbbell(); gear.box((-.20,-.16,s.z-.035),(.28,1.20,.07),PD(),None,.022); [(gear.box((-.20,y,(s.z-.07)/2),(.06,.06,s.z-.07),FR()),gear.box((-.20,y,.02),(.40,.06,.04),FR())) for y in(-.56,.24)]
    def pose(s,F,t):
        ln=79 if s.long(F) else 83; H=V((0,.14,s.z+.075+F.thigh*.975)); R=rot(X,ln); fz=H.z; 
        p=dict(pelvis=H,pelvisR=rot(X,ln*.92),chestR=R,headR=rot(X,ln*.80),ankle=V((.17,.16,F.ankle.z)),footR=rot(Z,8),knee=V((.15,-1,.1)),clav=(0,lerp(6,-9,t)))
        q=dict(p,clav=(0,3)); kx=.18; k=V((kx,.14-.02,s.z+.065)); q.update(ankle=k+V((0,F.shin*.992,.02)),footR=rot(X,82),toeR=rot(X,82),knee=V((0,-1,-.4))); S=shoulder(F,q); q.update(wrist=V((S.x-.01,S.y-.02,s.z+.034)),hd=nrm(.0,-1,0),hl=X,elbow=V((.5,.8,0)),curl=(-10,0,0),thumb=((.62,-.78,.05),(.72,-.68,.08),(.85,-.5,.05)))
        u=vslerp(nrm(.04,-.02,-1),R@nrm(.16,.44,-.9),t); fk(F,p,u,vslerp(nrm(0,-.03,-1),nrm(.0,-.03,-1),t),Y)
        # the standing foot reaches the floor
        D=F.solve2(p,q); s.ax=D['wrist.L'].to_3x3()@F.hl; s.p=F.gripp-s.ax*.014; s.check=dict(knee=ang(F.hipp,F.kneep,p['ankle']),leg_mm=1000*F.legres,oarm_mm=1000*F.other['armres'],okn=ang(F.other['hipp'],F.other['kneep'],q['ankle']),elbow_deg=ang(F.shp,F.elp,F.wrp)); return D
    def move(s,F,t): gear.along(s.db,s.p,s.ax)
STATIONS={'fedb:Standing_Biceps_Cable_Curl':CableCurl,'fedb:Triceps_Pushdown_-_Rope_Attachment':RopePushdown,'fedb:Straight-Arm_Pulldown':StraightArm,'fedb:Face_Pull':FacePull,'fedb:Triceps_Overhead_Extension_with_Rope':OverheadRope,'fedb:Cable_Crossover':Crossover,'fedb:Wide-Grip_Lat_Pulldown':Pulldown,'fedb:V-Bar_Pulldown':VPulldown,'fedb:Underhand_Cable_Pulldowns':UnderPulldown,'fedb:Seated_Cable_Rows':CableRow,'fedb:Cable_Crunch':CableCrunch,
'fedb:Machine_Bench_Press':ChestPress,'fedb:Machine_Shoulder_Military_Press':ShoulderPressM,'fedb:Butterfly':PecDeck,'fedb:Reverse_Machine_Flyes':RevFly,'fedb:Leg_Press':LegPress,'fedb:Calf_Press_On_The_Leg_Press_Machine':CalfPress,'fedb:Hack_Squat':HackSquat,'fedb:Leg_Extensions':LegExt,'fedb:Seated_Leg_Curl':SeatedLegCurl,'fedb:Lying_Leg_Curls':LyingLegCurl,'fedb:Standing_Calf_Raises':StandCalf,'lp:Bodyweight_Calf_Raise':BodyCalf,'fedb:Standing_Dumbbell_Calf_Raise':DBCalf,'fedb:Seated_Calf_Raise':SeatCalf,'fedb:Thigh_Abductor':HipMachine,'fedb:Thigh_Adductor':HipIn,'lp:EZ_Bar_Preacher_Curl':Preacher,
'fedb:Pullups':PullUp,'fedb:Chin-Up':ChinUp,'fedb:Hanging_Leg_Raise':HangLegRaise,'lp:Hanging_Knee_Raise':HangKneeRaise,'fedb:Parallel_Bar_Dip':Dips,'fedb:Bench_Dips':BenchDip,'fedb:Inverted_Row':InvertedRow,'fedb:Incline_Push-Up':InclinePush,'fedb:Decline_Push-Up':DeclinePush,'fedb:Push-Ups_-_Close_Triceps_Position':ClosePush,'fedb:Push-Up_Wide':WidePush,'fedb:Crunches':Crunch,'fedb:Sit-Up':SitUp,'fedb:Reverse_Crunch':ReverseCrunch,'fedb:Flat_Bench_Lying_Leg_Raise':LegRaise,'fedb:Butt_Lift_Bridge':Bridge,'fedb:Barbell_Hip_Thrust':HipThrust,'fedb:Hyperextensions_Back_Extensions':BackExt,'fedb:One-Arm_Dumbbell_Row':OneArmRow}
