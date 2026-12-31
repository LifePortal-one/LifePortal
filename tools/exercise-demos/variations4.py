"""The third hundred, part one: plate-loaded machines, the Smith machine and cables."""
from variations3 import *
# ================================================= plate-loaded machines
class IsoPress(ChestPress):
    """each arm pushes its own lever, with plates on it; rise: which way the hands go (degrees above level)"""
    sec=['front_delts','triceps']; tilt=-8; rise=-3; low=-.13; cam=CAM(50,10,.82,4.9,.02)
    def scene(s,F):
        upright(F,s.sz,s.tilt,.66); fr=FR(); gear.box((0,.56,.03),(1.0,.09,.06),fr); gear.box((0,.30,.03),(.09,.55,.06),fr); s.piv=V((.40,.54,1.62)); [gear.box((k*.40,.56,.83),(.07,.08,1.64),fr) for k in(1,-1)]; gear.cyl((-.44,.54,1.62),(.44,.54,1.62),.026,ST())
        s.han=grips(); s.arm=[gear.rod(.024,fr) for _ in(0,1)]; s.fwd=[gear.rod(.017,fr) for _ in(0,1)]; s.horn=[gear.rod(.020,ST()) for _ in(0,1)]; s.pl=[gear.rod(.165,RB(),96) for _ in(0,1)]; s.p2=[gear.rod(.085,AC(),64) for _ in(0,1)]
    def pose(s,F,t):
        p=seat(F,s.sz,0,s.tilt); p['clav']=(-2,lerp(-6,3,t)); S=shoulder(F,p); L=reach(F)*.972; c=F.chest@V((0,F.front-.035,F.sh.z+s.low)); gx=F.sh.x+.10; r=math.radians(s.rise); m=math.sqrt(L*L-.05**2); a=V((gx,c.y,c.z)); b=V((gx-.05,S.y-math.cos(r)*m,S.z+math.sin(r)*m)); bar(F,p,a.lerp(b,t),X,V((.8,.35,-.55)),-8,-Y); return s.done(F,p)
    def gearpose(s,F,t):
        a,b=s.hold(); s.both(s.han,a,b); k=V((.40,s.g.y+.02,s.g.z+.015)); s.both(s.arm,s.piv,k); s.both(s.fwd,k,b); m=s.piv.lerp(k,.52); s.both(s.horn,m,m+X*.17); s.both(s.pl,m+X*.05,m+X*.10); s.both(s.p2,m+X*.045,m+X*.105)
class IsoIncline(IsoPress): tilt=-16; rise=42; low=-.07; prim=['chest','front_delts']; sec=['triceps']; cam=CAM(50,10,.88,5.0,.02)
class IsoDecline(IsoPress): tilt=-10; rise=-30; low=-.20
class IsoShoulder(IsoPress):
    prim=['front_delts','side_delts']; sec=['triceps']; tilt=-5; cam=CAM(42,8,.98,5.3,.05)
    def scene(s,F): IsoPress.scene(s,F); s.piv=V((.42,.56,1.30))
    def pose(s,F,t):
        p=seat(F,s.sz,0,s.tilt); p['clav']=(lerp(0,11,t),0); fk(F,p,vslerp(nrm(.74,-.40,-.52),nrm(.26,-.10,1),t),vslerp(nrm(.02,-.06,1),nrm(-.05,-.04,1),t),X,-6); return s.done(F,p)
class IsoRow(IsoPress):
    """chest against a pad, the elbows go back"""
    prim=['lats']; sec=['biceps','mid_back']; cam=CAM(128,12,.86,5.2,-.10); chest=4
    def scene(s,F):
        fr=FR(); gear.stool(s.sz,0); y=F.front-F.hip.y-.055; gear.box((0,y,s.sz+.44),(.26,.07,.40),PD(),None,.026,rot(X,s.chest)); s.piv=V((.36,-1.02,1.72)); gear.box((0,y-.20,s.sz+.42),(.06,.36,.06),fr); gear.box((0,y-.38,(s.sz+.45)/2),(.08,.08,s.sz+.45),fr); gear.box((0,-.52,.03),(.09,1.15,.06),fr); gear.box((0,-1.04,.03),(.9,.09,.06),fr); [gear.box((k*.36,-1.04,.88),(.07,.08,1.74),fr) for k in(1,-1)]; gear.cyl((-.42,-1.02,1.72),(.42,-1.02,1.72),.026,ST())
        s.han=grips(); s.arm=[gear.rod(.024,fr) for _ in(0,1)]; s.fwd=[gear.rod(.017,fr) for _ in(0,1)]; s.horn=[gear.rod(.020,ST()) for _ in(0,1)]; s.pl=[gear.rod(.165,RB(),96) for _ in(0,1)]; s.p2=[gear.rod(.085,AC(),64) for _ in(0,1)]
    def body(s,F,t): p=seat(F,s.sz,0,s.chest,x=.20); p['clav']=(0,lerp(12,-10,t)); return p
    def pose(s,F,t):
        p=s.body(F,t); fk(F,p,sag(lerp(74,-34,t),.12),sag(lerp(80,88,t),lerp(.06,.0,t)),nrm(0,-.12,-1)); return s.done(F,p)
    def gearpose(s,F,t):
        a,b=s.hold(); s.both(s.han,a,b); k=V((.36,s.g.y-.03,s.g.z+.03)); s.both(s.arm,s.piv,k); s.both(s.fwd,k,a); m=s.piv.lerp(k,.45); s.both(s.horn,m,m+X*.17); s.both(s.pl,m+X*.05,m+X*.10); s.both(s.p2,m+X*.045,m+X*.105)
class IsoHighRow(IsoRow):
    """from high in front down to the sides"""
    prim=['mid_back']; sec=['lats','biceps']; cam=CAM(130,12,1.0,5.6,-.16)
    def scene(s,F): IsoRow.scene(s,F); s.piv=V((.36,-1.02,1.74))
    def body(s,F,t): p=seat(F,s.sz,0,s.chest,x=.20); p['clav']=(lerp(12,-3,t),lerp(8,-9,t)); return p
    def pose(s,F,t): p=s.body(F,t); fk(F,p,sag(lerp(128,-22,t),lerp(.10,.36,t)),sag(lerp(132,112,t),lerp(.04,-.10,t)),X); return s.done(F,p)
class CaptainKnee(Bare):
    """forearms on pads, back against a pad, knees come up"""
    prim=['abs']; sec=['obliques']; cam=CAM(56,8,1.12,5.4,-.08); lift='first'; hz=1.18
    def base(s,F): return dict(pelvis=V((0,0,s.hz*size(F))),pelvisR=rot(X,0),chestR=rot(X,-2),headR=rot(X,4),clav=(6,2),ankle=V((.09,.02,s.hz*size(F)-.8)),footR=rot(X,30),knee=-Y)
    def scene(s,F):
        measure(F); fr=FR(); p=s.base(F); s.S=S=shoulder(F,p); s.e=e=S+nrm(.08,-.10,-1)*F.ua; y=S.y+(F.back-F.sh.y)+.045; gear.box((0,y,S.z-.22),(.32,.07,.66),PD(),None,.026); gear.box((0,y+.10,.90*size(F)),(.09,.10,1.80*size(F)),fr); gear.box((0,y-.10,.03),(.09,.95,.06),fr); [gear.box((0,y+k,.03),(.72,.08,.06),fr) for k in(.14,-.50)]
        for k in(1,-1): gear.box((k*e.x,e.y-.10,e.z-.075),(.115,.36,.06),PD(),None,.022); gear.stretch(gear.rod(.022,fr),(k*e.x,e.y-.04,e.z-.12),(k*.05,y+.08,e.z-.12))
        s.han=grips(); s.hc=grips()
    def legs(s,F,p,t): H=p['pelvis']+p['pelvisR']@V((.085,0,0)); a=lerp(4,104,t); k=H+sag(a)*F.thigh*.999; p.update(ankle=k+sag(lerp(-6,6,t))*F.shin*.999,footR=rot(X,lerp(36,16,t)),knee=V((0,-1,.8*t))); return p
    def pose(s,F,t):
        p=s.base(F); p['pelvisR']=rot(X,lerp(0,-24,t)); s.legs(F,p,t); p['pelvis']+=s.S-shoulder(F,p); s.legs(F,p,t); fk(F,p,nrm(.08,-.10,-1),nrm(-.02,-1,.02),nrm(0,-.25,-1)); D=s.done(F,p); s.g=F.gripp.copy(); s.ax=(D['wrist.L'].to_3x3()@F.hl).normalized(); return D
    def move(s,F,t):
        a,b=s.g-s.ax*.07,s.g+s.ax*.06
        for i,m in((0,lambda v:v),(1,mirror)): gear.stretch(s.han[i],m(a),m(b)); gear.stretch(s.hc[i],m(b),m(V((s.e.x,s.e.y-.24,s.e.z-.10))))
class StandLegCurl(Two):
    """standing, the left heel comes up behind"""
    prim=['hamstrings']; sec=[]; only=1; cam=CAM(108,8,.80,4.8,-.05); lift='first'
    def scene(s,F):
        F.only=1; k=size(F); fr=FR(); s.H=V((0,-.02,F.ankle.z+(F.thigh+F.shin)*.992)); s.kn=V((F.hip.x,s.H.y-.012,s.H.z-F.thigh*.998)); gear.box((.0,s.kn.y-.125,s.kn.z+.12*k),(.40,.07,.20),PD(),None,.026); s.hz=1.02*k; s.by=-.52*k
        [gear.box((e*.23,-.62*k,s.hz/2),(.07,.07,s.hz),fr) for e in(1,-1)]; gear.cyl((-.30,s.by,s.hz),(.30,s.by,s.hz),.016,ST()); [gear.stretch(gear.rod(.018,fr),(e*.23,-.62*k,s.hz-.02),(e*.23,s.by,s.hz)) for e in(1,-1)]; gear.box((0,-.62*k,s.kn.z+.12*k),(.46,.06,.06),fr); gear.stretch(gear.rod(.022,fr),(0,-.60*k,s.kn.z+.12*k),(0,s.kn.y-.15,s.kn.z+.12*k)); gear.box((0,-.62*k,.03),(.70,.09,.06),fr); gear.box((.27,-.20,.03),(.07,.90,.06),fr)
        s.lv=gear.rod(.018,fr); s.rl=gear.rod(.045,PD(),64); s.pv=V((.27,s.kn.y,s.kn.z)); gear.box((.27,s.pv.y,s.pv.z/2),(.05,.06,s.pv.z),fr)
    def pose(s,F,t):
        ln=14; p=dict(pelvis=s.H,pelvisR=rot(X,4),chestR=rot(X,ln),headR=rot(X,ln*.4),knee=V((0,-1,0)),clav=(0,6)); q=other(p,**foot(F,.09,F.ankle.y,0,0,4)); fit(F,q); a=math.radians(lerp(8,104,t)); s.d=d=V((0,math.sin(a),-math.cos(a))); h=s.H+p['pelvisR']@V((F.hip.x,0,0)); kn=h+(V((s.kn.x,s.kn.y,s.kn.z))-h).normalized()*F.thigh*.999; s.k=kn; s.A=A=kn+d*F.shin*.999; f=math.degrees(a)+6; p.update(ankle=A,footR=rot(X,f),toeR=rot(X,f),knee=V((0,-1,-.35)))
        for e in(p,q): e.update(grip=V((F.sh.x+.02,s.by,s.hz)),hl=X,elbow=V((.6,.6,-.8)),r=.016,curl=FLAT,hd=nrm(0,-1,-.2))
        return s.both(F,p,q)
    def gearpose(s,F,t): n=V((0,-s.d.z,s.d.y)); c=s.A-s.d*.06+n*.10; gear.stretch(s.rl,V((.0,c.y,c.z)),V((.20,c.y,c.z))); gear.stretch(s.lv,s.pv,V((.27,c.y,c.z))); 
class AbMachine(Machine):
    """seated, the trunk curls forward against handles beside the head"""
    prim=['abs']; sec=['obliques']; cam=CAM(62,9,.80,4.8,-.06)
    def scene(s,F):
        upright(F,s.sz,-6,.44); fr=FR(); s.han=grips(); s.lv=[gear.rod(.022,fr) for _ in(0,1)]; s.x=[gear.rod(.018,fr) for _ in(0,1)]; s.piv=V((.34,.10,s.sz+.22)); gear.box((0,.52,.03),(.8,.09,.06),fr); [gear.box((k*.34,.30,(s.sz+.22)/2),(.06,.07,s.sz+.22),fr) for k in(1,-1)]; [gear.stretch(gear.rod(.02,fr),(k*.34,.30,s.sz+.20),(k*.34,.10,s.sz+.22)) for k in(1,-1)]; gear.box((0,.30,.03),(.74,.08,.06),fr)
        gear.box((0,.66,.55),(.26,.12,.90),RB(),None,.006); s.st=gear.box((0,.66,1.06),(.27,.13,.10),AC(),None,.006); [gear.cyl((k*.07,.66,.9),(k*.07,.66,1.36),.010,ST()) for k in(1,-1)]
    def pose(s,F,t):
        ln=lerp(-6,44,t); p=seat(F,s.sz,0,-4); p.update(pelvisR=rot(X,lerp(-4,2,t)),chestR=rot(X,ln),headR=rot(X,ln+lerp(4,8,t)),clav=(6,8)); R=p['chestR']; fk(F,p,R@nrm(.38,-.70,.30),R@nrm(-.30,.10,1),R@nrm(.1,-1,-.1)); return s.done(F,p)
    def gearpose(s,F,t): a,b=s.hold(); s.both(s.han,a,b); k=V((.34,s.g.y+.03,s.g.z+.02)); s.both(s.lv,s.piv,k); s.both(s.x,k,b); s.st.location=(0,.66,1.06+.14*t)
class TriMachine(PreacherMachine):
    """elbows on the pad, the lever is pushed down"""
    prim=['triceps']; sec=[]; cam=CAM(56,10,.80,4.5,-.10)
    def pose(s,F,t):
        p=seat(F,s.sz,0,8); p['clav']=(2,10); shoulder(F,p); e=s.e; a=lerp(126,90-s.tilt+10,t); r=math.radians(a); R=F.fa*.985+F.handlen*.84; bar(F,p,(.15,e.y-math.sin(r)*R,e.z-math.cos(r)*R),X,V((-.04,s.u.y,s.u.z)),0,sag(a)); return s.done(F,p)
class CurlMachine(Machine):
    """back against the pad, the upper arms at the sides, a lever beside each elbow"""
    prim=['biceps']; sec=['forearms']; cam=CAM(50,9,.80,4.6,-.05)
    def scene(s,F):
        upright(F,s.sz,-8,.62); fr=FR(); s.han=grips(); s.lv=[gear.rod(.020,fr) for _ in(0,1)]; s.x=[gear.rod(.017,fr) for _ in(0,1)]; s.pose(F,0); e=F.elp.copy(); s.pv=V((e.x+.085,e.y,e.z)); a=s.pv; b=V((a.x,.42,a.z))
        s.both([gear.rod(.034,RB()) for _ in(0,1)],a-X*.018,a+X*.022); s.both([gear.rod(.022,fr) for _ in(0,1)],a+X*.02,b+X*.02); [gear.box((k*(a.x+.02),.42,a.z/2),(.06,.07,a.z),fr) for k in(1,-1)]; gear.box((0,.42,.03),(2*a.x+.12,.09,.06),fr)
        gear.box((0,.62,.55),(.26,.12,.90),RB(),None,.006); s.st=gear.box((0,.62,1.06),(.27,.13,.10),AC(),None,.006); [gear.cyl((k*.07,.62,.9),(k*.07,.62,1.42),.010,ST()) for k in(1,-1)]
    def pose(s,F,t): p=seat(F,s.sz,0,-8); p['clav']=(0,-2); s.t=t; fk(F,p,V((.20,-.10,-1)),sag(lerp(24,138,t),.10),-X); return s.done(F,p)
    def gearpose(s,F,t):
        a,b=s.hold(); s.both(s.han,a,b); k=V((s.pv.x,s.g.y,s.g.z)); s.both(s.lv,s.pv,k); s.both(s.x,k,a if a.x>b.x else b); s.st.location=(0,.62,1.06+.18*t)
class OneRevFly(RevFly):
    """the left arm opens, the right one stays in front"""
    def scene(s,F): F.only=1; RevFly.scene(s,F)
    def done(s,F,p): return p
    check={}
    def pose(s,F,t):
        q=dict(RevFly.pose(s,F,0)); p=dict(RevFly.pose(s,F,t)); D=F.solve2(p,q); s.g=F.gripp.copy(); s.g2=mirror(F.other['gripp']); s.ax=Z; s.check=dict(elbow_deg=ang(F.shp,F.elp,F.wrp)); return D
    def gearpose(s,F,t):
        for i,g,k in((0,s.g,1),(1,s.g2,-1)): c=V((g.x,g.y,1.80)); gear.stretch(s.han[i],g+Z*.06,g-Z*.07); gear.stretch(s.dn[i],g+Z*.05,c); gear.stretch(s.top[i],c,V((k*.26,0,1.84)))
        s.st.location=(0,s.sy,1.06+.20*t)
class NarrowPressLeg(LegPress): fx=.075; prim=['quads']; sec=['glutes','hamstrings','calves']
class NarrowHack(HackSquat):
    prim=['quads']; sec=['glutes','hamstrings','calves']
    def scene(s,F): HackSquat.scene(s,F); s.A=V((.085,s.A.y,s.A.z))
class HackCalf(HackSquat):
    """legs nearly straight under the shoulder pads, only the heels move"""
    prim=['calves']; sec=[]; lift='first'; cam=CAM(112,8,.92,5.2,-.02)
    def pose(s,F,t):
        a=lerp(0,36,t); g0=s.fp@rot(Z,6); A0=V((.12,s.A.y,s.A.z)); B=A0+g0@(F.ball-F.ankle); fR=g0@rot(X,a); s.keep=s.A; A=B+fR@(F.ankle-F.ball); L=(F.thigh+F.shin)*.996; lo,hi=-.2,1.4
        for _ in range(22):
            m=(lo+hi)/2; H=s.base+s.u*m
            if (H+V((F.hip.x,0,0))-A).length<L: lo=m
            else: hi=m
        p=dict(pelvis=H,pelvisR=s.R,chestR=s.R,headR=rot(X,-16),ankle=A,footR=fR,toeR=g0,knee=V((.10,-1,.6)),clav=(0,0)); S=shoulder(F,p); s.S=S; g=S+s.n*.13+V((.045,0,.075)); p.update(grip=g,hl=rot(X,-s.tl)@V((0,-1,0)),hd=s.u,elbow=V((.5,-.5,-1)),r=.016,curl=FLAT); s.H=H; return s.done(F,p)
class SeatCalfPress(Machine):
    """sitting against the pad, legs nearly straight; the balls of the feet push a plate away on a low rail"""
    prim=['calves']; sec=[]; cam=CAM(76,10,.62,4.9,-.22); lo,hi=-18,34
    def scene(s,F):
        s.sz=.52; upright(F,s.sz,-14,.66); fr=FR(); s.han=grips(); s.hc=[gear.rod(.016,fr) for _ in(0,1)]; L=F.thigh+F.shin
        s.bz=s.sz+.17; s.plate=gear.box((0,0,0),(.52,.035,.22),RB(),None,.010); s.post=gear.box((0,0,0),(.08,.05,.68),fr); s.car=gear.box((0,0,0),(.24,.20,.07),ST(),None,.008)
        gear.box((0,-L*.5-.05,.045),(.10,L+.75,.07),fr); gear.box((0,-L-.36,.03),(.62,.08,.06),fr); gear.box((0,.62,.03),(.50,.30,.06),fr); gear.box((0,.40,.045),(.10,.5,.07),fr)
        gear.box((0,.66,.55),(.26,.12,.90),RB(),None,.006); s.st=gear.box((0,.66,1.06),(.27,.13,.10),AC(),None,.006); [gear.cyl((k*.07,.66,.9),(k*.07,.66,1.42),.010,ST()) for k in(1,-1)]
    def pose(s,F,t):
        s.t=t; f0=rot(X,-90); fR=f0@rot(X,lerp(s.lo,s.hi,t)); o=fR@(F.ankle-F.ball); H=V((0,0,s.sz+.095)); x=.12; az=s.bz+o.z; L=(F.thigh+F.shin)*.992
        A=V((x,H.y-math.sqrt(L*L-(az-H.z)**2-(x-F.hip.x)**2),az)); s.B=V((x,A.y-o.y,s.bz)); R=rot(X,-14)
        p=dict(pelvis=H,pelvisR=R,chestR=R,headR=rot(X,-4),ankle=A,footR=fR,toeR=f0,knee=V((.10,-.1,1)),clav=(-2,0)); p.update(grip=V((.262,-.02,s.sz+.03)),hl=Y,hd=nrm(.05,.05,-1),elbow=V((.5,1,-.1)),r=.016,curl=FLAT); return s.done(F,p)
    def gearpose(s,F,t):
        y=s.B.y-F.ball.z-.018; s.plate.location=(0,y,s.bz+.065); s.post.location=(0,y-.04,.43); s.car.location=(0,y-.03,.115)
        a,b=s.hold(); s.both(s.han,a,b); s.both(s.hc,b if b.y>a.y else a,V((.10,.06,s.sz-.05))); s.st.location=(0,.66,1.06+.12*t)
# ================================================= Smith machine
class SmithClose(SmithPress): gx=.0; prim=['triceps']; sec=['chest','front_delts']; flare=(.5,-1,-.9); low=-.20
class SmithDecline(SmithPress):
    inc=-20; low=-.17; y0=-.30; bz=Decline.bz; legs=Decline.legs; cam=CAM(128,22,.92,6.0,-.02)
    def body(s,F): return s.legs(F,Press.body(s,F))
    def scene(s,F): Press.scene(s,F); hook(s,F)
class SmithRow(SmithFrame,BentRow):
    """the bar goes straight up and down"""
    cam=CAM(116,13,.98,5.9,-.08); plate=.18; prim=['mid_back']; sec=['lats','biceps','rear_delts']; lean=54
    def scene(s,F): measure(F); s.rails(F)
    def pose(s,F,t):
        p=s.body(F); p['clav']=(0,lerp(8,-9,t)); S=shoulder(F,p); gx=F.sh.x+s.gx; q=dict(p,clav=(0,0)); S0=shoulder(F,q); y=S0.y+.075; a,b=-.42,.0
        for _ in range(18):
            m=(a+b)/2; c=F.chest@V((0,F.belly-.024,F.sh.z+m))
            if c.y>y: a=m
            else: b=m
        L=reach(F)*.985; S=shoulder(F,p); z=S.z-math.sqrt(L*L-s.gx**2-(S.y-y)**2); bar(F,p,(gx,y,lerp(z,c.z,t)),X,V((.42,.55,1)),0,-Z); return s.done(F,p)
class SmithUpright(SmithFrame,UprightRow):
    long=True; plate=.15; prim=['neck_traps']; sec=['side_delts','biceps','mid_back']; cam=CAM(34,8,1.0,5.8)
    def scene(s,F): measure(F); s.rails(F)
    def pose(s,F,t):
        p=stand(F); p['clav']=(lerp(0,7,t),0); S=shoulder(F,p); gx=.135; y=F.sh.y-.182; z0=S.z-math.sqrt(reach(F)**2-(S.y-y)**2-(S.x-gx)**2)*.992; p.update(grip=V((gx,y,lerp(z0,S.z-.10,t))),hl=X,elbow=V((1,-.05,.45)),r=.014,curl=FLAT,hd=vslerp(nrm(0,-.12,-1),nrm(0,-.45,-.9),t)); return s.done(F,p)
class SmithCalf(SmithFrame,BarCalf):
    cam=CAM(126,7,1.0,5.9,0)
    def scene(s,F): BarCalf.scene(s,F); s.rails(F)
    def gearpose(s,F,t): BarCalf.gearpose(s,F,t); s.barp=V((0,s.g.y,s.g.z)); SmithFrame.move(s,F,t)
class SmithStiff(SmithFrame,StiffDL):
    prim=['hamstrings']; sec=['glutes','lower_back']; plate=.20; z0=.36; cam=CAM(116,9,1.0,6.0,-.02)
    def scene(s,F): s.rails(F)
    def clear(s,F,p,z): return F.ankle.y-.108
class SmithSplit(BarLunge):
    """one foot behind on a bench; the bar stays on its rails"""
    plate=.18; high=.42; step=.92; cam=CAM(62,9,1.0,6.0,.10); prim=['quads']; sec=['glutes','hamstrings','calves']
    def setup(s,F): BarLunge.setup(s,F); s.scene(F)
    def scene(s,F): Bulgarian.scene(s,F); SmithFrame.rails(s,F); s.y0=None
    def legs(s,F,t):
        p,q=Lunge.legs(s,F,t); L=(F.thigh+F.shin)*.9985; Y0=.02
        for _ in range(3):
            F.solve(dict(p,wrist=V((.3,0,.8)),hd=-Z,hl=X,elbow=Y)); d=Y0-(F.chest@V((0,F.h('neck01').y+.088,F.sh.z+.052))).y; H=p['pelvis']; H=V((0,H.y+d,H.z)); mx=min(A.z+math.sqrt(max(.01,(L*k)**2-(H.y-A.y)**2)) for A,k in((p['ankle'],.992),(q['ankle'],.988))); H.z=min(H.z,mx); p['pelvis']=H; q['pelvis']=H.copy()
        return p,q
    def gearpose(s,F,t): s.bar.location=s.barp; SmithFrame.move(s,F,t)
# ================================================= cables
class CableOverPress(Crossover):
    """two low cables behind, pressed overhead"""
    prim=['front_delts','side_delts']; sec=['triceps']; cam=CAM(32,7,1.05,6.2,.12)
    def station(s,F): return [tower(.72,.16,x=k*.60,side=-1,arm=.26,top=2.0) for k in(1,-1)]
    def pose(s,F,t): p=stand(F,lean=2); p['clav']=(lerp(0,12,t),0); fk(F,p,vslerp(nrm(.72,-.42,-.55),nrm(.24,-.05,1),t),vslerp(nrm(.06,0,1),nrm(-.08,0,1),t),X,-6); return s.done(F,p)
class BenchCableFly(Cable,Fly):
    """lying between two low cables"""
    att='d'; lift='up'; sec=['front_delts']; cam=CAM(30,22,.72,6.2,.05); pose=Fly.pose; scene=DBBench.scene
    def setup(s,F):
        Cable.setup(s,F); s.pose(F,1); [T.update(L0=None) for T in s.T]; s.gearpose(F,1)
    def station(s,F): DBBench.scene(s,F); y=shoulder(F,s.body(F)).y; return [tower(y,.18,x=k*1.38,side=-1,arm=.0,width=.15,top=1.75) for k in(1,-1)]
class InclineCableFly(BenchCableFly): inc=32; prim=['chest','front_delts']; sec=[]
class RopeRearRow(CableRow):
    """the rope comes to the upper chest, elbows high and wide"""
    att='rope'; prim=['rear_delts']; sec=['mid_back','biceps']; cam=CAM(128,20,.66,5.0,-.42)
    def station(s,F): T=CableRow.station(s,F); return T
    def pose(s,F,t):
        ln=lerp(10,-4,t); H=V((0,0,s.sz+.095)); A=V((.17,s.fy+.0,s.sz-.09)); p=dict(pelvis=H,pelvisR=rot(X,ln*.6),chestR=rot(X,ln),headR=rot(X,ln*.3),ankle=A,footR=rot(X,-76)@rot(Z,4),knee=V((.12,-.1,1)),clav=(lerp(0,3,t),lerp(12,-10,t))); u=vslerp(nrm(-.02,-1,-.30),nrm(1,.16,-.12),t); f=vslerp(nrm(-.08,-1,-.22),nrm(-.42,-1,.02),t); fk(F,p,u,f,vslerp(nrm(0,-.1,-1),nrm(-.45,.1,-.9),t)); return s.done(F,p)
class OneCross(CableOne):
    """one arm sweeps down and across"""
    prim=['chest']; sec=['front_delts']; cam=CAM(20,8,1.05,5.9,-.05,.22)
    def station(s,F): return tower(.10,2.0,x=1.30,side=-1,arm=.14)
    def pose(s,F,t):
        p=bent(F,168,14,lambda F,p:p['pelvis'].y*.5+shoulder(F,p).y*.5,x=.13); q=other(p); p['clav']=(0,lerp(-4,11,t)); u=vslerp(nrm(1,-.10,.08),nrm(.06,-.76,-.66),t); f=vslerp(nrm(1,-.50,.10),nrm(-.46,-.72,-.56),t); fk(F,p,u,f,vslerp(nrm(.2,.1,-1),nrm(.30,.55,-.75),t)); onhip(F,q); return s.two(F,p,q)
class LowTriOne(CableOne):
    """back to the stack; the cable comes up behind the shoulder"""
    prim=['triceps']; sec=[]; cam=CAM(128,7,1.10,5.4,.20)
    def station(s,F): return tower(.98,.16,x=.20,side=-1,arm=.28)
    def pose(s,F,t):
        p=stand(F,lean=5); q=other(p); p['clav']=(12,0); u=nrm(.10,-.14,1); b=math.radians(lerp(124,8,t)); fk(F,p,u,V((lerp(-.10,.0,t),math.sin(b),math.cos(b))),X); onhip(F,q); return s.two(F,p,q)
class CableExternal(CableOne):
    """elbow at the side, the forearm turns outwards"""
    prim=['rear_delts','side_delts']; sec=[]; cam=CAM(14,14,1.02,5.0,-.05,-.22); sx=-1.05; ty=-.30; a0,a1=-50,58
    def station(s,F): return tower(s.ty,F.el.z-.02,x=s.sx,side=-1,arm=.10,top=1.95)
    def pose(s,F,t):
        p=stand(F,x=.13); q=other(p); a=math.radians(lerp(s.a0,s.a1,t)); fk(F,p,V((.13,-.03,-1)),V((math.sin(a),-math.cos(a),.0)),-Z); onhip(F,q); return s.two(F,p,q)
class CableInternal(CableExternal): prim=['front_delts']; sec=[]; sx=1.20; ty=-.10; a0,a1=58,-50; cam=CAM(-14,14,1.02,5.2,-.05,.30)
class CableLift(WoodChop):
    """from low on one side to high on the other"""
    sec=['front_delts']; cam=CAM(-14,9,1.02,6.0,-.05,.22)
    def scene(s,F): s.T=tower(-.04,.16,x=1.20,side=-1,arm=.14,top=1.95); s.han=gear.rod(.016,RB()); s.ro=[gear.rod(.005,RB()) for _ in(0,1)]; s.pose(F,0); s.gearpose(F,0)
    def pose(s,F,t): return WoodChop.pose(s,F,1-t)
VAR4={'Leverage_Chest_Press':IsoPress,'Leverage_Incline_Chest_Press':IsoIncline,'Leverage_Decline_Chest_Press':IsoDecline,'Leverage_Shoulder_Press':IsoShoulder,'Leverage_Iso_Row':IsoRow,'Leverage_High_Row':IsoHighRow,'Standing_Leg_Curl':StandLegCurl,'Ab_Crunch_Machine':AbMachine,'Machine_Triceps_Extension':TriMachine,'Machine_Bicep_Curl':CurlMachine,'Calf_Press':SeatCalfPress,'Narrow_Stance_Leg_Press':NarrowPressLeg,'Narrow_Stance_Hack_Squats':NarrowHack,
'Smith_Machine_Close-Grip_Bench_Press':SmithClose,'Smith_Machine_Decline_Press':SmithDecline,'Smith_Machine_Bent_Over_Row':SmithRow,'Smith_Machine_Upright_Row':SmithUpright,'Smith_Machine_Calf_Raise':SmithCalf,'Smith_Machine_Stiff-Legged_Deadlift':SmithStiff,'Smith_Single-Leg_Split_Squat':SmithSplit,
'Cable_Shoulder_Press':CableOverPress,'Flat_Bench_Cable_Flyes':BenchCableFly,'Incline_Cable_Flye':InclineCableFly,'Cable_Rope_Rear-Delt_Rows':RopeRearRow,'Single-Arm_Cable_Crossover':OneCross,'Standing_Low-Pulley_One-Arm_Triceps_Extension':LowTriOne,'External_Rotation_with_Cable':CableExternal,'Cable_Internal_Rotation':CableInternal,'Standing_Cable_Lift':CableLift}
VARIATIONS4={**{'fedb:'+k:v for k,v in VAR4.items()},'lp:Captains_Chair_Knee_Raise':CaptainKnee,'lp:Hack_Squat_Calf_Raise':HackCalf,'lp:One_Arm_Machine_Reverse_Fly':OneRevFly}
