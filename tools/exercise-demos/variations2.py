"""More variations: cables, pull-ups, dips, rows and machines."""
from variations import *
# ================================================= cables
class CloseFront(Pulldown): bw=.30; gx=-.045; pole=(.45,-.25,-1); sec=['biceps','mid_back']
class BehindNeck(Pulldown):
    """the bar comes down behind the head"""
    gx=.27; pole=(.8,.05,-1); cam=CAM(142,12,1.12,5.6,-.10)
    def pose(s,F,t):
        p=seat(F,s.sz,-.06,lerp(4,12,t),x=.17); p['headR']=rot(X,lerp(4,34,t)); p['clav']=(lerp(15,-2,t),lerp(0,-8,t)); S=shoulder(F,p); gx=F.sh.x+s.gx; L=reach(F)*.985; hi=V((gx,S.y-.04,S.z+math.sqrt(L*L-s.gx**2-.04**2))); c=F.chest@V((0,F.h('neck01').y+.125,F.sh.z+.075)); lo=V((gx,c.y,c.z)); g=hi.lerp(lo,t); g.y=lerp(hi.y,lo.y,ease01(t/.55)); bar(F,p,g,X,V(s.pole),0); return s.done(F,p)
class RopeStraight(StraightArm):
    att='rope'; sec=[]
    def pose(s,F,t):
        p=bent(F,166,24,lambda F,p:p['pelvis'].y*.6+shoulder(F,p).y*.4,x=.12); a=lerp(116,8,t); fk(F,p,sag(a,.04),sag(a+9,lerp(-.12,.03,t)),rot(X,-(a+9))@Y); return s.done(F,p)
class RopeCurl(CableCurl):
    att='rope'; prim=['biceps','forearms']; sec=[]
    def pose(s,F,t): p=stand(F,lean=-3); a=lerp(14,130,t); fk(F,p,V((.05,-.04,-1)),sag(a,-.10),rot(X,-a)@Y); return s.done(F,p)
class CableReverse(CableCurl):
    prim=['forearms']; sec=['biceps']
    def pose(s,F,t):
        p=stand(F,lean=-3); S=shoulder(F,p); e=S+V((.10,-.04,-1)).normalized()*F.ua; a=math.radians(lerp(16,120,t)); R=F.fa*.985+F.handlen*.84; bar(F,p,(F.sh.x+.015,e.y-math.sin(a)*R,e.z-math.cos(a)*R),X,e-S,0,sag(math.degrees(a))); return s.done(F,p)
class CablePreacher(Cable):
    prim=['biceps']; sec=['forearms']; cam=CAM(62,10,.80,5.2,-.36); bw=.24
    def station(s,F): s.sz=SEATZ(F); s.sc=Preacher(); s.sc.sz=s.sz; s.sc.scene(F); [setattr(o,'hide_render',True) for o in s.sc.bar.children]; return tower(-1.42,.16)
    def pose(s,F,t):
        q=s.sc; p=seat(F,s.sz,0,8); p['clav']=(2,10); S=shoulder(F,p); e=S+V((-.04,q.u.y,q.u.z)).normalized()*F.ua; a=lerp(90-q.tilt+8,140,t); r=math.radians(a); R=F.fa*.985+F.handlen*.84; bar(F,p,(.14,e.y-math.sin(r)*R,e.z-math.cos(r)*R),-X,e-S,0,sag(a)); return s.done(F,p)
class HighCurl(Crossover):
    """arms out at shoulder height, hands curl to the head"""
    prim=['biceps']; sec=['forearms']; cam=CAM(20,8,1.05,7.3,-.05)
    def station(s,F): return [tower(.10,F.sh.z+.10,x=k*1.45,side=-1,arm=.14,top=2.16) for k in(1,-1)]
    def pose(s,F,t):
        p=stand(F); p['clav']=(4,0); a=math.radians(lerp(6,128,t)); f=V((math.cos(a),-.10,math.sin(a))); u=nrm(1,-.10,.06); n=V((-math.sin(a),0,math.cos(a))); fk(F,p,u,f,f.cross(n)); return s.done(F,p)
class LowCross(Crossover):
    """from low at the sides to up in front of the chest"""
    prim=['chest']; sec=['front_delts']; cam=CAM(24,8,1.0,6.4,-.05)
    def station(s,F): return [tower(-.14,.18,x=k*1.25,side=-1,arm=.14) for k in(1,-1)]
    def pose(s,F,t):
        p=stand(F,lean=5); p['clav']=(lerp(0,4,t),lerp(-4,10,t)); u=vslerp(nrm(.62,.12,-1),nrm(.10,-1,-.12),t); f=vslerp(nrm(.66,-.10,-1),nrm(-.34,-1,.24),t); l=vslerp(nrm(.6,.6,.2),nrm(.75,-.10,-.45),t); fk(F,p,u,f,l); return s.done(F,p)
class RearFlyCable(Two):
    """each hand holds the cable of the other side; the arms open"""
    prim=['rear_delts']; sec=['mid_back']; cam=CAM(152,10,1.08,6.4,-.10); lift='first'
    def scene(s,F):
        st,rb=ST(),RB(); s.T=[tower(-.62,F.sh.z+.16,x=k*1.10,arm=.14,top=2.16) for k in(-1,1)]; s.han=[gear.rod(.015,rb) for _ in(0,1)]; s.ro=[gear.rod(.005,rb) for _ in range(4)]; s.pose(F,0); s.gearpose(F,0)
    def pose(s,F,t):
        p=stand(F); p['clav']=(0,lerp(9,-9,t)); q=other(p)
        for e,z in((p,.10),(q,-.06)): a=math.radians(lerp(112,8,t)); u=V((math.cos(a),-math.sin(a),lerp(z,0,t))); b=a+math.radians(lerp(8,10,t)); fk(F,e,u,V((math.cos(b),-math.sin(b),lerp(z,0,t))),-Z)
        D=s.both(F,p,q); s.ax=[(D['wrist.L'].to_3x3()@F.hl).normalized(),mirror(F.other['ax'])]; return D
    def gearpose(s,F,t):
        for i,g in((0,s.g),(1,s.g2)):
            a,b=g-s.ax[i]*.055,g+s.ax[i]*.055; T=s.T[i]; u=(T['pul']-g).normalized(); J=g+u*.13; gear.stretch(s.han[i],a,b); gear.stretch(s.ro[2*i],a,J); gear.stretch(s.ro[2*i+1],b,J); haul(T,J)
class CableShrug(Cable):
    prim=['neck_traps']; sec=['forearms']; cam=CAM(140,9,1.0,5.0,-.20); bw=.30
    def station(s,F): return tower(-.95,.16)
    def pose(s,F,t):
        p=stand(F,lean=-2); p['clav']=(lerp(-2,8.5,t),0); S=shoulder(F,p); g=V((F.sh.x+.03,S.y-.165,S.z-math.sqrt(reach(F)**2-.165**2-.03**2)*.992)); bar(F,p,g,X,V((.6,.6,-.3)),0,-Z); return s.done(F,p)
class CableUpright(Cable):
    prim=['side_delts','neck_traps']; sec=['biceps']; cam=CAM(44,7,.98,5.0,-.28)
    def station(s,F): return tower(-.95,.16)
    def pose(s,F,t):
        p=stand(F,lean=-2); p['clav']=(lerp(0,7,t),0); S=shoulder(F,p); gx=.13; z0=S.z-math.sqrt(reach(F)**2-.165**2-(S.x-gx)**2)*.992; p.update(grip=V((gx,S.y-lerp(.165,.22,t),lerp(z0,S.z-.10,t))),hl=X,elbow=V((1,-.05,.45)),r=.014,curl=FLAT,hd=vslerp(nrm(0,-.12,-1),nrm(0,-.45,-.9),t)); return s.done(F,p)
class VPushdown(RopePushdown):
    """the hands on a short angled bar"""
    att='v'
    def pose(s,F,t): p=stand(F,lean=11,y=.035); a=lerp(98,9,t); fk(F,p,V((-.06,-.12,-1)),sag(a,-.34+.10*t),rot(X,-a)@nrm(.35,1,0)); return s.done(F,p)
class ReversePushdown(Cable):
    prim=['triceps']; sec=['forearms']; cam=CAM(112,7,1.02,5.0,-.26)
    def station(s,F): return tower(-.92,2.09,arm=.41)
    def pose(s,F,t):
        p=stand(F,lean=9,y=.035); S=shoulder(F,p); e=S+nrm(.03,-.12,-1)*F.ua; a=math.radians(lerp(100,12,t)); R=F.fa*.985+F.handlen*.84; bar(F,p,(F.sh.x-.01,e.y-math.sin(a)*R,e.z-math.cos(a)*R),-X,e-S,0,sag(math.degrees(a))); return s.done(F,p)
class CableChest(Crossover):
    """standing, handles pushed straight forward from the chest"""
    prim=['chest']; sec=['triceps','front_delts']; cam=CAM(38,8,1.05,6.0,-.10)
    def station(s,F): return [tower(1.05,F.sh.z-.02,x=k*.62,side=-1,arm=.20,top=2.16) for k in(1,-1)]
    def pose(s,F,t):
        p=stand(F,lean=8,y=-.02); p['clav']=(0,lerp(-6,9,t)); fk(F,p,vslerp(nrm(1,.12,-.42),nrm(.10,-1,-.06),t),vslerp(nrm(.05,-1,.02),nrm(-.12,-1,.02),t),nrm(1,0,-.25)); return s.done(F,p)
class CableOne(Two):
    """the left hand holds one handle; T: the tower"""
    only=1; lift='first'
    def scene(s,F): F.only=s.only; s.T=s.station(F); rb=RB(); s.han=gear.rod(.015,rb); s.ro=[gear.rod(.005,rb) for _ in(0,1)]; s.pose(F,0); s.gearpose(F,0)
    def two(s,F,p,q): D=s.both(F,p,q); s.ax=(D['wrist.L'].to_3x3()@F.hl).normalized(); return D
    def gearpose(s,F,t): g=s.g; a,b=g-s.ax*.055,g+s.ax*.055; u=(s.T['pul']-g).normalized(); J=g+u*.13; gear.stretch(s.han,a,b); gear.stretch(s.ro[0],a,J); gear.stretch(s.ro[1],b,J); haul(s.T,J)
class OneLatPull(CableOne):
    prim=['lats']; sec=['biceps','mid_back']; cam=CAM(134,11,1.12,5.6,-.12)
    def station(s,F): s.sz=SEATZ(F); T=tower(-.86,2.10,x=.20,arm=.44,top=2.22); gear.stool(s.sz,0); return T
    def pose(s,F,t):
        p=seat(F,s.sz,0,lerp(-4,-10,t),x=.17); q=other(p); p['clav']=(lerp(15,-3,t),lerp(2,-7,t)); u=vslerp(nrm(.12,-.34,1),nrm(.30,.02,-1),t) if t in(0,1) else nrm(*(lambda a:(.12+.45*math.sin(math.pi*t)+.12*t,-.9*math.sin(a)-.34*(1-t),math.cos(a)))(math.pi*t)); f=vslerp(nrm(.0,-.34,1),nrm(-.06,-.30,1),t); fk(F,p,u,f,turn(f,X,-80*t));
        S=shoulder(F,q); q.update(wrist=V((q['ankle'].x+.0,-F.thigh*.62,s.sz+.205)),hd=nrm(0,-1,-.05),hl=X,elbow=V((1,.3,-.2)),**PALM); return s.two(F,p,q)
class CableLateral(CableOne):
    """the low cable crosses in front of the body"""
    prim=['side_delts']; sec=['neck_traps']; cam=CAM(20,7,.95,5.2,0,-.18)
    def station(s,F): return tower(.02,.16,x=-.95,side=-1,arm=.12,top=1.95)
    def pose(s,F,t):
        p=stand(F); q=other(p); p['clav']=(lerp(0,5,t),2); a=math.radians(lerp(-8,86,t)); c=lerp(.9,.24,t); d=lambda b:V((math.sin(b)*math.cos(c),-abs(math.sin(b))*math.sin(c)-.16*(1-t),-math.cos(b))); fk(F,p,d(a),d(a+.03),Y); onhip(F,q); return s.two(F,p,q)
class CableFront(CableOne):
    """back to the stack, one arm raised in front"""
    prim=['front_delts']; sec=['side_delts']; cam=CAM(62,7,.98,5.2,.18)
    def station(s,F): return tower(.95,.16,x=.20,side=-1,arm=.30)
    def pose(s,F,t):
        p=stand(F,lean=2); q=other(p); a=lerp(2,92,t); fk(F,p,sag(a-2,.10),sag(a+4,.02),X); onhip(F,q); return s.two(F,p,q)
class CableCurlOne(CableOne):
    prim=['biceps']; sec=['forearms']; cam=CAM(54,7,.95,5.0,-.30)
    def station(s,F): return tower(-.98,.16,x=.20)
    def pose(s,F,t):
        p=stand(F,lean=-2); q=other(p); fk(F,p,V((.10,-.02,-1)),sag(lerp(14,134,t),.04),-X); onhip(F,q); return s.two(F,p,q)
class CableTriOne(CableOne):
    prim=['triceps']; sec=['forearms']; cam=CAM(112,7,1.02,5.0,-.26)
    def station(s,F): return tower(-.92,2.09,x=.20,arm=.41)
    def pose(s,F,t):
        p=stand(F,lean=9,y=.03); q=other(p); a=lerp(100,9,t); fk(F,p,V((.03,-.12,-1)),sag(a,.0),X); onhip(F,q); return s.two(F,p,q)
class CableRowOne(CableOne):
    prim=['mid_back','lats']; sec=['biceps','rear_delts']; cam=CableRow.cam
    def station(s,F): return CableRow.station(s,F)
    def pose(s,F,t):
        ln=lerp(12,-5,t); H=V((0,0,s.sz+.095)); A=V((.17,s.fy+.0,s.sz-.09)); w=rot(Z,lerp(-10,8,t)); p=dict(pelvis=H,pelvisR=rot(X,ln*.6),chestR=w@rot(X,ln),headR=rot(X,ln*.3),ankle=A,footR=rot(X,-76)@rot(Z,4),knee=V((.12,-.1,1)),clav=(0,lerp(12,-10,t))); q=other(p,clav=(0,0)); u=vslerp(nrm(.0,-1,-.32),nrm(.16,.62,-1),t); f=vslerp(nrm(-.10,-1,-.22),nrm(-.08,-1,-.05),t); fk(F,p,u,f,nrm(0,-.1,-1)); onhip(F,q); return s.two(F,p,q)
class PullThrough(Cable):
    """rope between the legs, hips forward"""
    att='rope'; prim=['glutes']; sec=['hamstrings','lower_back']; cam=CAM(74,8,.82,5.4,.32)
    def station(s,F): return tower(1.30,.18,side=-1,arm=.24,top=1.95)
    def pose(s,F,t):
        p=bent(F,lerp(150,176,t),lerp(68,-3,t),lambda F,p:p['pelvis'].y*.62+shoulder(F,p).y*.38-.01,x=.22,toe=14,head=.5); S=shoulder(F,p); d=vslerp(nrm(0,.62,-1),nrm(0,-.30,-1),t); L=F.arm*.985; w=V((.045,S.y,S.z))+V((0,d.y,d.z))*math.sqrt(L*L-(S.x-.045)**2); p.update(wrist=w,hd=(w-S).normalized(),hl=nrm(0,.9,-.3),elbow=V((1,-.2,0)),curl=FLAT,r=.013); return s.done(F,p)
class Pallof(Two):
    """the cable pulls from the side; the hands go straight out and the body does not turn"""
    prim=['abs','obliques']; sec=['front_delts','chest']; cam=CAM(24,9,1.02,5.6,-.05,-.30); lift='first'
    def scene(s,F): s.T=tower(-.04,F.sh.z-.20,x=-1.22,side=-1,arm=.14,top=2.05); s.han=gear.rod(.016,RB()); s.ro=[gear.rod(.005,RB()) for _ in(0,1)]; s.pose(F,0); s.gearpose(F,0)
    def pose(s,F,t):
        p=bent(F,164,4,lambda F,p:shoulder(F,p).y-.03,x=.17); q=other(p); S=shoulder(F,p); y=lerp(F.front-.075,S.y-math.sqrt((F.arm*.985)**2-S.x**2)-.055,t); c=V((0,y,F.sh.z-.17)); s.c=c
        for e,x,z in((p,.040,.0),(q,.052,.0)): e.update(wrist=c+V((x,.075,z)),hd=nrm(-.45,-1,0),hl=-Z,elbow=V((1,.2,-.8)),curl=(66,80,46),r=.015)
        return s.both(F,p,q)
    def gearpose(s,F,t): c=s.c; gear.stretch(s.han,c-Z*.055,c+Z*.055); u=(s.T['pul']-c).normalized(); J=c+u*.15; gear.stretch(s.ro[0],c-Z*.05,J); gear.stretch(s.ro[1],c+Z*.05,J); haul(s.T,J)
class WoodChop(Two):
    """from high on one side to low on the other, arms long, trunk turning"""
    prim=['obliques','abs']; sec=['front_delts']; cam=CAM(14,9,1.02,6.0,-.05,-.22); lift='first'
    def scene(s,F): s.T=tower(-.04,2.02,x=-1.20,side=-1,arm=.14,top=2.16); s.han=gear.rod(.016,RB()); s.ro=[gear.rod(.005,RB()) for _ in(0,1)]; s.pose(F,0); s.gearpose(F,0)
    def pose(s,F,t):
        w=lerp(-46,46,t); p=bent(F,lerp(170,150,t),lerp(0,16,t),lambda F,p:shoulder(F,p).y*.5+p['pelvis'].y*.5-.02,x=.20,toe=14); R=rot(X,lerp(0,14,t)); p['chestR']=rot(Z,w)@R; p['pelvisR']=rot(Z,w*.3)@p['pelvisR']; p['headR']=rot(Z,w*.8)@rot(X,lerp(-8,12,t)); p['clav']=(lerp(10,0,t),8); q=other(p); F.solve(dict(p,wrist=V((.3,0,.8)),hd=-Z,hl=X,elbow=Y)); M=F.chest@V((0,F.sh.y,F.sh.z)); el=lerp(38,-46,t); d=rot(Z,w)@V((0,-math.cos(math.radians(el)),math.sin(math.radians(el)))); L=F.arm*.955; c=M+d*(math.sqrt(L*L-F.sh.x**2)+.05); s.c=c; s.ax=(rot(Z,w)@V((0,math.sin(math.radians(el)),math.cos(math.radians(el))))).normalized(); sd=(rot(Z,w)@X)
        def hand(e,m,k,off): W=c+sd*k*.030-d*.075+s.ax*off; e.update(wrist=m(W),hd=m(d-sd*k*.40),hl=m(-s.ax),elbow=m(sd*k*1-Z*.5),curl=(66,80,46),r=.015)
        hand(p,lambda v:v.copy(),1,.03); hand(q,mirror,-1,-.03); return s.both(F,p,q)
    def gearpose(s,F,t): c=s.c; gear.stretch(s.han,c-s.ax*.075,c+s.ax*.075); u=(s.T['pul']-c).normalized(); J=c+u*.15; gear.stretch(s.ro[0],c-s.ax*.07,J); gear.stretch(s.ro[1],c+s.ax*.07,J); haul(s.T,J)
class CableKick(Two):
    """a strap at the left ankle; the leg goes back"""
    prim=['glutes']; sec=['hamstrings']; only=1; cam=CAM(82,7,.86,5.2,-.18); lift='first'
    def scene(s,F): F.only=1; k=size(F); s.T=tower(-1.05,.16,arm=.24,top=1.75); s.st=gear.rod(.052,RB(),48); s.hz=1.02*k; s.by=by=-.62*min(1,k); gear.cyl((-.30,by,s.hz),(.30,by,s.hz),.016,ST()); [gear.stretch(gear.rod(.016,FR()),(e*.17,-1.0,s.hz),(e*.17,by,s.hz)) for e in(1,-1)]; s.pose(F,0); s.gearpose(F,0)
    def pose(s,F,t):
        ln=lerp(18,26,t); H=V((0,-.02,F.ankle.z+(F.thigh+F.shin)*.985)); p=dict(pelvis=H,pelvisR=rot(X,ln*.7),chestR=rot(X,ln),headR=rot(X,ln*.4),knee=V((0,-1,0)),clav=(0,6)); q=other(p,**foot(F,.10,F.ankle.y,0,0,6)); a=lerp(-20,34,t); h=H+p['pelvisR']@V((F.hip.x,0,0)); d=V((0,math.sin(math.radians(a)),-math.cos(math.radians(a)))); s.d=d; A=h+d*(F.thigh+F.shin)*.99; A.z=max(A.z,.125); p.update(ankle=A,footR=rot(X,a+4),toeR=rot(X,a+4)); s.A=A
        for e in(p,q): e.update(grip=V((F.sh.x+.02,s.by,s.hz)),hl=X,elbow=V((.6,.6,-.8)),r=.016,curl=FLAT,hd=nrm(0,-1,-.2)); 
        fit(F,q); return s.both(F,p,q)
    def gearpose(s,F,t): c=s.A-s.d*.045; gear.stretch(s.st,c-s.d*.025,c+s.d*.025); haul(s.T,c-Y*.055)
# ================================================= pull-ups and dips
class VPullUp(PullUp):
    """palms facing each other on a narrow handle hung over the bar"""
    gx=None; pole=(.55,-.1,-1); sec=['biceps','mid_back']; cam=CAM(128,4,1.36,6.3,.0)
    def scene(s,F): PullUp.scene(s,F); b=s.bz; s.bz-=.14; st=ST(); [gear.cyl((k*.055,-.075,s.bz),(k*.055,.075,s.bz),.016,RB()) for k in(1,-1)]; [gear.stretch(gear.rod(.009,st),(k*.055,y,s.bz),(0,y*.35,b+.012)) for k in(1,-1) for y in(.07,-.07)]
    def pose(s,F,t):
        ln=lerp(-3,-20,t); p=dict(pelvis=V((0,0,1.2)),pelvisR=rot(X,ln*.5),chestR=rot(X,ln),headR=rot(X,ln*.6-4),clav=(lerp(16,-2,t),lerp(4,-6,t))); s.legs(F,p,t); S=shoulder(F,p); L=reach(F)*.985; z0=math.sqrt(L*L-(S.x-.055)**2-.02**2); want=V((0,lerp(.02,.20,t),s.bz-lerp(z0,.13,t))); p['pelvis']+=V((0,want.y-S.y,want.z-S.z)); s.legs(F,p,t); p.update(grip=V((.055,0,s.bz)),hl=-Y,elbow=V(s.pole),curl=FLAT,r=.016,hd=Z)
        for _ in range(5): F.solve(p); v=(F.wrp-F.elp).normalized(); p['hd']=V((v.x,0,v.z)).normalized()
        return s.done(F,p)
class RearPullUp(PullUp):
    """the bar ends behind the neck"""
    gx=.27; pole=(.9,.1,-1); cam=CAM(146,5,1.36,6.3,.0)
    def pose(s,F,t):
        ln=lerp(0,14,t); p=dict(pelvis=V((0,0,1.2)),pelvisR=rot(X,ln*.5),chestR=rot(X,ln),headR=rot(X,lerp(0,36,t)),clav=(lerp(16,-2,t),lerp(0,-8,t))); s.legs(F,p,t); S=shoulder(F,p); gx=F.sh.x+s.gx; L=reach(F)*.985; z0=math.sqrt(L*L-s.gx**2); c=F.chest@V((0,F.h('neck01').y+.125,F.sh.z+.075)); w0=S-V((0,0,s.bz))+V((0,-S.y,-S.z+s.bz-z0)); d0=V((0,-S.y,s.bz-z0-S.z)); d1=V((0,-c.y,s.bz-c.z)); d=d0.lerp(d1,t); d.y=lerp(d0.y,d1.y,ease01(t/.7)); p['pelvis']+=d; s.legs(F,p,t); bar(F,p,(gx,0,s.bz),X,V(s.pole),0); return s.done(F,p)
class WeightPullUp(PullUp):
    """a plate on a belt"""
    cam=CAM(112,4,1.36,6.3,.0)
    def scene(s,F): PullUp.scene(s,F); s.pl=plate(.16,.05); s.ch=[gear.rod(.006,ST()) for _ in(0,1)]
    def pose(s,F,t): D=PullUp.pose(s,F,t); s.w=D['root']@F.hipc; return D
    def move(s,F,t):
        c=s.w+V((0,-.20,-.36)); s.pl.matrix_world=Matrix.Translation(c).to_4x4()
        for i,k in((0,1),(1,-1)): gear.stretch(s.ch[i],s.w+V((k*.13,-.075,.03)),c+Z*.05)
class BandPullUp(PullUp):
    """an elastic band from the bar, down the front of the body and under the knees, carries part of the weight"""
    sec=['biceps','mid_back']; cam=CAM(112,4,1.36,6.3,.0); y0=.15
    def scene(s,F): PullUp.scene(s,F); m=gear.mat('Band',(.62,.10,.07),.5); s.bd=[gear.rod(.011,m) for _ in range(4)]; s.bt=gear.rod(.011,m)
    def legs(s,F,p,t): k=p['pelvis']+V((.075,-F.thigh*.50,-F.thigh*.85)); p.update(ankle=k+V((-.01,F.shin*.80,-F.shin*.58)),footR=rot(X,66),knee=V((.02,-1,-.2)))
    def pose(s,F,t): D=PullUp.pose(s,F,t); s.k=F.kneep.copy(); return D
    def move(s,F,t):
        k=s.k; r=k.x+.03
        for i,q in((0,1),(1,-1)):
            f=V((q*r*.8,k.y-.075,k.z-.015)); u=V((q*r,k.y+.01,k.z-.085)); gear.stretch(s.bd[i],V((q*.03,-.018,s.bz)),f); gear.stretch(s.bd[i+2],f,u)
        gear.stretch(s.bt,V((-r,k.y+.01,k.z-.085)),V((r,k.y+.01,k.z-.085)))
class ScapPull(PullUp):
    """arms stay straight; only the shoulder blades pull down"""
    prim=['mid_back','neck_traps']; sec=['lats']; cam=CAM(150,5,1.36,6.4,.0)
    def pose(s,F,t):
        ln=lerp(0,-7,t); p=dict(pelvis=V((0,0,1.2)),pelvisR=rot(X,ln*.5),chestR=rot(X,ln),headR=rot(X,-4),clav=(lerp(26,-6,t),lerp(0,-6,t))); s.legs(F,p,t); S=shoulder(F,p); gx=F.sh.x+.10; L=reach(F)*.985; w=V((0,.0,s.bz-math.sqrt(L*L-.10**2))); p['pelvis']+=V((0,w.y-S.y,w.z-S.z)); s.legs(F,p,t); bar(F,p,(gx,0,s.bz),X,V((.7,.5,-.2)),0); return s.done(F,p)
class ChestDip(Dips): prim=['chest']; sec=['triceps','front_delts']; lean=(18,36)
class TriDip(Dips): prim=['triceps']; sec=['chest','front_delts']; lean=(1,7)
class WeightedBenchDip(BenchDip):
    """feet on a second bench, a plate on the thighs"""
    cam=CAM(62,10,.58,4.9,-.36)
    def scene(s,F): BenchDip.scene(s,F); s.pl=plate(.17,.05); y=-F.thigh-F.shin; s.fy=y; gear.box((0,y-.02,s.z-.055),(.80,.30,.07),PD(),None,.022); [gear.box((k*.30,y-.02,(s.z-.09)/2),(.06,.30,s.z-.09),FR()) for k in(1,-1)]
    def pose(s,F,t):
        w=V((F.sh.x+.03,.035,s.z+.030)); want=lerp(168,88,t); a,b=.05,F.arm+.12; ln=lerp(3,-2,t); p=dict(pelvis=V((0,-.10,.6)),pelvisR=rot(X,ln-3),chestR=rot(X,ln),headR=rot(X,ln),clav=(lerp(-2,5.5,t),-4),ankle=V((.11,s.fy,s.z+.055)),footR=rot(X,-62),toeR=rot(X,-62),knee=V((.03,-.2,1))); S0=shoulder(F,p); y=lerp(-.045,-.075,t); p0=p['pelvis'].copy()
        for _ in range(16):
            m=(a+b)/2; p['pelvis']=p0+V((0,y-S0.y,s.z+m-S0.z)); p.update(wrist=w,hd=nrm(.10,-1,-.55),hl=X,elbow=V((.22,1,.1)),curl=(30,30,20),thumb=PALM['thumb']); F.solve(p)
            if ang(F.shp,F.elp,F.wrp)<want: a=m
            else: b=m
        D=s.done(F,p); s.check['leg_mm']=1000*F.legres; h,k=F.hipp,F.kneep; u=(k-h).normalized(); n=X.cross(u); n=n if n.z>0 else -n; s.c=V((0,0,0))+h.lerp(k,.46)+n*.115; s.c.x=0; s.u=u; s.n=n; return D
    def move(s,F,t): s.pl.matrix_world=Matrix.Translation(s.c)@Matrix((X,s.n,X.cross(s.n))).transposed().to_4x4()
class StrapRow(InvertedRow):
    """two straps hang from the bar; palms face each other"""
    cam=CAM(116,8,.90,5.9,-.10)
    def scene(s,F):
        measure(F); s.top=2.05; s.hz=.86; gear.cyl((-.62,0,s.top),(.62,0,s.top),.016,ST()); [(gear.box((k*.64,0,s.top/2),(.07,.07,s.top+.05),FR()),gear.box((k*.64,0,.03),(.08,.70,.06),FR())) for k in(1,-1)]; s.han=grips(); s.sr=[gear.rod(.012,gear.mat('Strap',(.70,.45,.05),.7)) for _ in(0,1)]; s.bz=s.hz
    def pose(s,F,t):
        gx=lerp(F.sh.x+.02,F.sh.x+.055,t); L=reach(F)*.985
        def body(b,y): u=V((0,math.cos(b),math.sin(b))); R=rot(X,-(90-math.degrees(b))); A=V((.09,y,.052)); H=A+u*(F.thigh+F.shin)*.997; return dict(pelvis=V((0,H.y,H.z)),pelvisR=R,chestR=R,headR=rot(X,-(90-math.degrees(b))+10),ankle=A,footR=rot(X,-(90-math.degrees(b))+4),knee=R@-Y,clav=(0,lerp(8,-10,t)))
        if not hasattr(s,'fy'): q=body(math.radians(30),0); shoulder(F,q); s.fy=-(F.chest@V((0,F.front,F.sh.z-.14))).y
        a,b=math.radians(2),math.radians(55)
        for _ in range(18):
            m=(a+b)/2; p=body(m,s.fy); S=shoulder(F,p); c=F.chest@V((0,F.front+.02,F.sh.z-.16)); v0=s.hz-S.z-math.sqrt(max(0,L*L-(S.y)**2)); v=lerp(v0,s.hz-c.z,t)
            if v>0: a=m
            else: b=m
        up=p['chestR']@-Z; p.update(grip=V((gx,0,s.hz)),hl=up,elbow=V((.35,.3,-1)),curl=FLAT,r=.016,hd=Z)
        for _ in range(6): F.solve(p); v=(F.wrp-F.elp).normalized(); p.update(hd=v,hl=(up-v*up.dot(v)).normalized())
        D=s.done(F,p); s.g=F.gripp.copy(); s.ax=(D['wrist.L'].to_3x3()@F.hl).normalized(); return D
    def move(s,F,t):
        a,b=s.g-s.ax*.06,s.g+s.ax*.06
        for i,m in((0,lambda v:v),(1,mirror)): gear.stretch(s.han[i],m(a),m(b)); gear.stretch(s.sr[i],m(s.g+Z*.012),m(V((F.sh.x+.02,0,s.top))))
VAR2={'Close-Grip_Front_Lat_Pulldown':CloseFront,'Wide-Grip_Pulldown_Behind_The_Neck':BehindNeck,'Rope_Straight-Arm_Pulldown':RopeStraight,'One_Arm_Lat_Pulldown':OneLatPull,'Cable_Hammer_Curls_-_Rope_Attachment':RopeCurl,'Reverse_Cable_Curl':CableReverse,'Cable_Preacher_Curl':CablePreacher,'High_Cable_Curls':HighCurl,'Low_Cable_Crossover':LowCross,'Cable_Rear_Delt_Fly':RearFlyCable,'Cable_Shrugs':CableShrug,'Upright_Cable_Row':CableUpright,'Triceps_Pushdown_-_V-Bar_Attachment':VPushdown,'Reverse_Grip_Triceps_Pushdown':ReversePushdown,'Standing_Cable_Chest_Press':CableChest,'Standing_Low-Pulley_Deltoid_Raise':CableLateral,'Front_Cable_Raise':CableFront,'Standing_One-Arm_Cable_Curl':CableCurlOne,'Cable_One_Arm_Tricep_Extension':CableTriOne,'Seated_One-arm_Cable_Pulley_Rows':CableRowOne,'Pull_Through':PullThrough,'Pallof_Press':Pallof,'Standing_Cable_Wood_Chop':WoodChop,'One-Legged_Cable_Kickback':CableKick,
'V-Bar_Pullup':VPullUp,'Wide-Grip_Rear_Pull-Up':RearPullUp,'Weighted_Pull_Ups':WeightPullUp,'Band_Assisted_Pull-Up':BandPullUp,'Scapular_Pull-Up':ScapPull,'Dips_-_Chest_Version':ChestDip,'Dips_-_Triceps_Version':TriDip,'Weighted_Bench_Dip':WeightedBenchDip,'Inverted_Row_with_Straps':StrapRow}
VARIATIONS2={'fedb:'+k:v for k,v in VAR2.items()}
