"""The fifth hundred, part one: chains and bands on the big lifts, more barbell work."""
from variations7 import *
SQ=dict(prim=['quads'],sec=['glutes','hamstrings','calves','lower_back','adductors'])
PULLS=['glutes','hamstrings','mid_back','neck_traps','quads','forearms']
PRESSES=dict(prim=['triceps'],sec=['chest','front_delts'])
# ================================================= chains and bands on a barbell
class Loaded:
    """put before a barbell class: something hangs from, or holds, the ends of the bar"""
    ex=.875
    def setup(s,F): super().setup(F); s.pose(F,0); s.load0(F)
    def move(s,F,t): super().move(F,t); s.hang(F,V((0,s.barp.y,s.barp.z)))
class Chains(Loaded):
    """a chain on each end; what is lifted off the floor hangs, the rest lies in a ring"""
    chain=1.75; gap=.043
    def load0(s,F):
        st=gear.mat('Chain',(.42,.44,.48),.32,1.); s.n=int(s.chain/s.gap); s.ln=[]
        for i in range(2*s.n):
            bpy.ops.mesh.primitive_torus_add(major_segments=20,minor_segments=8,major_radius=.021,minor_radius=.0062); o=bpy.context.object; o.data.transform(Matrix.Diagonal((1.35,.86,1,1))); o.data.materials.append(st); [setattr(f,'use_smooth',True) for f in o.data.polygons]; s.ln.append(o)
    def hang(s,F,c):
        r=.085; fl=getattr(s,'floor',0)+.012; h=c.z-.02-fl
        for j,k in enumerate((1,-1)):
            for i in range(s.n):
                a=(i+.5)*s.gap; tw=rot(X,90*(i%2)+20)
                if a<h: P=V((k*s.ex,c.y,c.z-.02-a)); R=Matrix((V((0,0,-1)),V((1,0,0)),V((0,-1,0)))).transposed()@tw
                else: e=(a-h)/r; P=V((k*(s.ex+r-r*math.cos(e)),c.y+r*math.sin(e),fl+.007*e/2)); d=V((k*math.sin(e),math.cos(e),0)); R=Matrix((d,Z.cross(d),Z)).transposed()@rot(X,(90*(i%2)+20)*.55)
                s.ln[j*s.n+i].matrix_world=Matrix.Translation(P)@R.to_4x4()
class Bands(Loaded):
    """elastic from pegs on the floor to the ends of the bar"""
    def load0(s,F):
        m=BAND(); s.y0=s.barp.y; z=getattr(s,'floor',0); [(gear.box((k*s.ex,s.y0,z+.03),(.16,.44,.06),FR()),gear.cyl((k*(s.ex-.07),s.y0,z+.085),(k*(s.ex+.07),s.y0,z+.085),.018,ST())) for k in(1,-1)]; s.b=[gear.rod(.0085,m) for _ in range(4)]; s.lp=[gear.rod(.036,m,40) for _ in(0,1)]; s.zp=z+.085
    def hang(s,F,c):
        for i,k in enumerate((1,-1)):
            q=V((k*s.ex,c.y,c.z)); gear.stretch(s.lp[i],q-X*.012,q+X*.012)
            for j,e in enumerate((1,-1)): gear.stretch(s.b[2*i+j],V((k*s.ex,s.y0+e*.020,s.zp)),q+V((0,e*.031,0)))
class Reverse(Bands):
    """elastic from the top of a frame, taking weight off at the bottom"""
    up=2.35
    def load0(s,F):
        m=BAND(); s.y0=s.barp.y; fr=FR(); X1=1.14
        for k in(1,-1): gear.box((k*X1,s.y0,s.up/2),(.08,.08,s.up),fr); gear.box((k*X1,s.y0,.03),(.08,1.0,.06),fr)
        gear.box((0,s.y0,s.up),(2*X1+.08,.08,.08),fr); s.zp=s.up-.03; s.b=[gear.rod(.0085,m) for _ in range(4)]; s.lp=[gear.rod(.036,m,40) for _ in(0,1)]; [gear.cyl((k*s.ex-.012,s.y0,s.up),(k*s.ex+.012,s.y0,s.up),.060,m) for k in(1,-1)]
class BoxSquat(BackSquat):
    """wide stance; the hips go back until they sit on a box"""
    K=88; leanmax=36; x=.30; toe=30; cam=CAM(54,9,.84,4.9,.08); prim=SQ['prim']; sec=SQ['sec']
    def scene(s,F): measure(F); H=s.legs(F,1)['pelvis']; z=H.z-.092; gear.box((0,H.y+.09,z/2),(.42,.40,z),gear.mat('Wood',(.50,.33,.17),.6),None,.010)
class ChainBench(Chains,Press): chain=1.25; prim=PRESSES['prim']; sec=PRESSES['sec']; cam=CAM(56,26,.60,5.3,.10)
class ChainFloor(Chains,FloorPress): chain=.95; cam=CAM(54,20,.34,5.4,.05)
class RevBench(Reverse,Press): up=1.95; prim=PRESSES['prim']; sec=PRESSES['sec']+['forearms']; cam=CAM(38,16,.95,6.6,.02)
class ChainSquat(Chains,BackSquat): prim=SQ['prim']; sec=SQ['sec']; cam=CAM(33,9,.80,5.0,0)
class BandSquatBar(Bands,BackSquat): prim=SQ['prim']; sec=SQ['sec']; cam=CAM(33,9,.80,5.0,0)
class RevSquat(Reverse,WideSquat): prim=SQ['prim']; sec=SQ['sec']; cam=CAM(30,8,1.12,7.0,0)
class ChainBox(Chains,BoxSquat): cam=CAM(50,9,.80,5.2,.06)
class BandBox(Bands,BoxSquat): cam=CAM(50,9,.80,5.2,.06)
class RevBox(Reverse,BoxSquat): cam=CAM(46,8,1.12,7.0,.04)
class ChainPull(Chains,Pull): chain=1.05; prim=['lower_back']; sec=PULLS; cam=CAM(44,9,.74,5.2,-.04)
class BandPull(Bands,Pull): prim=['lower_back']; sec=PULLS; cam=CAM(44,9,.74,5.2,-.04)
class RevPull(Reverse,Pull): prim=['lower_back']; sec=['glutes','hamstrings','quads','calves']; cam=CAM(40,8,1.12,7.0,-.04)
class ChainSumo(Chains,Sumo): chain=1.05; prim=['hamstrings']; sec=['adductors','glutes','quads','lower_back','neck_traps','forearms']; cam=CAM(24,9,.76,5.2,-.04)
class BandSumo(Bands,Sumo): prim=ChainSumo.prim; sec=ChainSumo.sec; cam=ChainSumo.cam
class RevSumo(Reverse,Sumo): prim=ChainSumo.prim; sec=ChainSumo.sec; cam=CAM(24,8,1.12,7.0,-.04)
class BandRack(Bands,RackPull): sec=['glutes','hamstrings','quads','neck_traps','forearms']; cam=CAM(122,11,.78,5.5,-.02)
class BoardPress(Press):
    """the bar comes down to boards on the chest"""
    prim=PRESSES['prim']; sec=PRESSES['sec']+['forearms']; gx=.09; cam=CAM(56,24,.62,4.8,.10); hh=.075
    def scene(s,F): Press.scene(s,F); w=gear.mat('Wood',(.50,.33,.17),.6); s.bd=[gear.box((0,0,0),(.12,.30,.034),w,None,.004) for _ in(0,1)]
    def pose(s,F,t):
        p=s.body(F); S=shoulder(F,p); gx=F.sh.x+s.gx; L=reach(F)*.985; top=V((gx,S.y-.03,S.z+math.sqrt(L*L-s.gx**2-.03**2))); c=F.chest@V((0,F.front-.018,F.sh.z-.15)); s.c=F.chest@V((0,F.front-.022,F.sh.z-.15)); g=top.lerp(V((gx,c.y,c.z+s.hh)),t); g.y=lerp(top.y,c.y,t**.8); bar(F,p,g,X,V(s.flare),-6); return s.done(F,p)
    def move(s,F,t): [setattr(o,'location',s.c+Z*(.006+.036*i)) for i,o in enumerate(s.bd)]
def pins(z,y,x=.50):
    """a low rack: the bar lies on its two rods"""
    fr=FR()
    for k in(1,-1): gear.cyl((k*x,y-.30,z-.032),(k*x,y+.30,z-.032),.016,ST()); [gear.box((k*x,y+e*.30,(z+.10)/2),(.06,.06,z+.10),fr) for e in(1,-1)]; gear.box((k*x,y,.03),(.07,.86,.06),fr)
class PinPress(BoardPress):
    """from the pins of a rack, just above the chest"""
    hh=.10; lift='first'; sec=['chest','front_delts','lats','mid_back']; cam=CAM(56,24,.66,5.1,.10)
    def pose(s,F,t): return BoardPress.pose(s,F,1-t)
    def move(s,F,t): pass
    def setup(s,F): s.bar=gear.barbell(s.plate); Press.scene(s,F); s.bd=[]; s.pose(F,0); pins(s.barp.z,s.barp.y,.56)
class PinMorning(GoodMorning):
    """the bar starts on pins, the trunk comes up from there"""
    prim=['hamstrings']; sec=['glutes','lower_back','abs']; lift='first'; leanmax=62; cam=CAM(116,10,.86,5.2,-.05)
    def scene(s,F): measure(F); s.pose(F,0); pins(s.barp.z,s.barp.y,.56)
    def pose(s,F,t): return GoodMorning.pose(s,F,1-t)
# ================================================= deadlifts and squats
class Deficit(Pull):
    """standing on a low platform, the plates start below the feet"""
    h=.085; floor=-.085; z0=.225-.085; K0=88; prim=['lower_back']; sec=PULLS; cam=CAM(48,9,.72,5.0,-.04)
    def scene(s,F): measure(F); gear.box((0,F.ankle.y-.09,-s.h/2-.001),(.62,.52,s.h),RB(),None,.006)
class DeficitRDL(RDL):
    h=.085; floor=-.085; z0=.20; K0,K1=150,177; prim=['hamstrings']; sec=['glutes','lower_back','neck_traps','forearms']; cam=CAM(116,9,.80,5.0,-.02); scene=Deficit.scene
class WideStiff(StiffDL):
    x=.36; toe=26; gx=.20; K0,K1=168,177; z0=.33; prim=['hamstrings']; sec=['adductors','glutes','lower_back']; cam=CAM(34,9,.82,4.9,-.02)
class StiffMorning(GoodMorning): K=173; leanmax=74; top=176; prim=['lower_back']; sec=['glutes','hamstrings']
class Zercher(FrontSquat):
    """the bar lies in the bend of the elbows"""
    leanmax=24; K=64; plate=.20; prim=['quads']; sec=['glutes','hamstrings','calves']; cam=CAM(36,8,.84,4.8,0)
    def load(s,F,p): return shoulder(F,p).y-.12
    def pose(s,F,t):
        p=s.legs(F,t); p['clav']=(0,4); R=p['chestR']; fk(F,p,R@nrm(.16,-.62,-1),R@nrm(-.42,-.52,.80),R@nrm(.55,-.75,-.15)); p.update(curl=(60,80,46)); D=F.solve(p); s.chk(F,p); e=F.elp; f=(F.wrp-F.elp).normalized(); s.barp=V((0,e.y,e.z))+V((0,f.y,f.z))*.045+V((0,-.028,.036)); return D
class HackBar(BB):
    """the bar behind the legs"""
    prim=['quads']; sec=['hamstrings','calves','forearms']; cam=CAM(118,9,.76,4.9,.0); lift='first'; K0=74
    def scene(s,F): measure(F)
    def pose(s,F,t):
        p=bent(F,lerp(s.K0,176,t),lerp(34,0,t),lambda F,p:shoulder(F,p).y*.55+p['pelvis'].y*.45-.03,x=.15,toe=14,knee_out=4,tilt=.8); p['clav']=(0,-3); S=shoulder(F,p); k,h=F.kneep,F.hipp; L=reach(F)*.985; gx=.31
        a=p['ankle'].y+.135; b=p['pelvis'].y+F.but-F.hip.y+.045; y=lerp(a,b,ease01(t)); z=S.z-math.sqrt(max(.01,L*L-(gx-S.x)**2-(y-S.y)**2)); bar(F,p,(gx,y,z),X,V((.7,.6,.1)),0,-Z); s.z=z; D=s.done(F,p); s.check['z']=100*z; return D
class KneelSquat(BB):
    """on both knees, the hips go back to the heels and up again"""
    floor=-.012; plate=.18; prim=['glutes']; sec=['hamstrings','lower_back','abs']; cam=CAM(62,9,.62,4.6,.05); lift='up'
    def scene(s,F): measure(F); gear.mat_floor()
    def pose(s,F,t):
        kz=.062; a=math.radians(lerp(2,52,t)); ln=lerp(3,30,t); k0=-.10; p=dict(pelvis=V((0,k0+F.thigh*.985*math.sin(a),kz+F.thigh*.985*math.cos(a))),pelvisR=rot(X,ln*.8),chestR=rot(X,ln),headR=rot(X,ln*.5),ankle=V((.15,k0+F.shin*.985,kz+.02)),footR=rot(X,76),toeR=rot(X,76),knee=V((.10,-1,-.3)))
        traps(s,F,p); D=s.done(F,p); s.barp=F.gripp*1; s.barp.x=0; return D
class OneLegSquat(BarLunge):
    """one foot behind on a bench, the bar on the back"""
    high=.42; step=.92; cam=CAM(62,9,.92,5.1,.10); prim=['quads']; sec=['glutes','hamstrings','calves']
    def setup(s,F): BarLunge.setup(s,F); Bulgarian.scene(s,F)
def tipbar(s,F,p,wide=.21):
    """the bar on the back when the trunk bends or turns: it follows the chest"""
    p['clav']=(6,-10); R=p['chestR']; F.solve(dict(p,wrist=V((.3,0,.8)),hd=-Z,hl=X,elbow=Y)); g=F.chest@V((F.sh.x+wide,F.h('neck01').y+.088,F.sh.z+.052)); fwd=R@nrm(0,-.1,1); l=R@X; p.pop('wrist',None); p.update(grip=g,hd=fwd,hl=l,elbow=R@V((.15,.45,-1)),r=.014,curl=FLAT); F.solve(p)
    for _ in range(4): v=(fwd*.35+(F.wrp-F.elp).normalized()*.65); p['hd']=(v-l*v.dot(l)).normalized(); F.solve(p)
    s.bm=Matrix.Translation(F.chest@V((0,F.h('neck01').y+.088,F.sh.z+.052)))@R.to_4x4(); return p
class BarTwo(Two):
    """a bar on the back, left and right side on their own"""
    plate=.15
    def scene(s,F): s.bar=gear.shortbar(s.plate); s.more(F)
    def more(s,F): pass
    def tip(s,F,p,q): tipbar(s,F,q); tipbar(s,F,p); return s.both(F,p,q)
    def gearpose(s,F,t): s.bar.matrix_world=s.bm
class BarSideBend(BarTwo):
    prim=['obliques']; sec=['abs','lower_back']; cam=CAM(10,7,.98,4.9); lift='cycle'
    def glow(s,u): return .65+.35*abs(math.sin(2*math.pi*u))
    def pose(s,F,u):
        w=27*math.sin(2*math.pi*u); p=stand(F,x=.16); p.update(pelvisR=rot(Y,w*.08),chestR=rot(Y,w),headR=rot(Y,w*.7)); return s.tip(F,p,other(p))
class BarTwist(BarTwo):
    """sitting, the trunk turns to one side and the other"""
    prim=['obliques']; sec=['abs']; cam=CAM(24,18,.78,4.7,-.05); lift='cycle'; glow=BarSideBend.glow
    def more(s,F): s.sz=SEATZ(F); gear.box((0,.06,s.sz-.035),(.80,.32,.07),PD(),None,.022); [gear.box((k*.32,.06,(s.sz-.07)/2),(.06,.26,s.sz-.07),FR()) for k in(1,-1)]
    def pose(s,F,u):
        w=42*math.sin(2*math.pi*u); p=seat(F,s.sz,0,0,x=.19,toe=14,out=.18); p.update(chestR=rot(Z,w),headR=rot(Z,w*.45),pelvisR=rot(Z,w*.10)); return s.tip(F,p,other(p))
class SideSquat(BarTwo):
    """feet wide; the hips go down over the left foot, the right leg stays long"""
    prim=['quads']; sec=['hamstrings','adductors','glutes']; cam=CAM(14,8,.84,5.0,0,.05); lift='up'
    def pose(s,F,t):
        k=size(F); ln=lerp(2,26,t); W=.42*k; q0=dict(knee=V((.35,-1,.1)),**foot(F,W,F.ankle.y,0,0,24)); L=(F.thigh+F.shin)*.9985; H=V((lerp(0,.30*k,t),F.ankle.y+lerp(-.01,.20*k,ease01(t)),F.ankle.z+lerp(L,.56*L,t))); p=dict(pelvis=H,pelvisR=rot(X,ln*.8),chestR=rot(X,ln),headR=rot(X,ln*.4),**q0); fit(F,p); q=other(p,knee=V((.15,-1,.1)),**foot(F,W,F.ankle.y,0,0,14)); fit(F,q); m=min(p['pelvis'].z,q['pelvis'].z); p['pelvis'].z=q['pelvis'].z=m; return s.tip(F,p,q)
class BarJump(BB,JumpSquat):
    """a jump squat with a bar on the back"""
    long=False; plate=.13; prim=['quads']; sec=['glutes','calves','hamstrings','lower_back']; lift='cycle'; cam=CAM(40,7,1.0,5.6); scene=JumpSquat.scene
    def pose(s,F,u): return JumpSquat.pose(s,F,u)
    def done(s,F,p): [p.pop(n,None) for n in('thumb','grip')]; traps(s,F,p); D=BB.done(s,F,p); s.barp=F.gripp*1; s.barp.x=0; return D
# ================================================= calves
class BarSeatCalf(Machine):
    """sitting, a padded bar on the thighs, the balls of the feet on a block"""
    prim=['calves']; sec=[]; cam=CAM(62,9,.58,4.4,-.18)
    def setup(s,F): measure(F); s.sz=.50; s.scene(F)
    def seat(s,F): gear.box((0,.04,s.sz-.035),(.80,.32,.07),PD(),None,.022); [gear.box((k*.32,.04,(s.sz-.07)/2),(.06,.26,s.sz-.07),FR()) for k in(1,-1)]; s.by=-F.thigh*.97-.06; gear.box((0,s.by-.06,.05),(.56,.18,.10),RB(),None,.012)
    def scene(s,F): s.seat(F); s.bar=gear.shortbar(.16); gear.cyl((-.19,0,0),(.19,0,0),.040,PD(),s.bar,.006)
    def legs(s,F,a): B=V((.12,s.by,.10+F.ball.z)); fR=rot(X,a); return dict(pelvis=V((0,.02,s.sz+.095)),pelvisR=rot(X,4),chestR=rot(X,4),headR=rot(X,8),ankle=B+fR@(F.ankle-F.ball),footR=fR,toeR=Matrix.Identity(3),knee=V((.02,-.6,1)),clav=(0,3))
    def pose(s,F,t): p=s.legs(F,lerp(-16,30,t)); shoulder(F,p); k=F.kneep.copy(); s.c=V((0,k.y+.075,k.z+.098)); bar(F,p,(.27,s.c.y,s.c.z),X,V((.7,.6,-.6)),0,nrm(0,-.8,-.5)); return s.done(F,p)
    def gearpose(s,F,t): s.bar.location=s.c
class DBSeatCalf(Two):
    """one leg at a time, a dumbbell upright on the thigh"""
    prim=['calves']; sec=[]; only=1; cam=CAM(66,9,.58,4.2,-.18); lift='first'; seat=BarSeatCalf.seat; legs=BarSeatCalf.legs
    def scene(s,F): s.sz=.50; s.seat(F); s.db=gear.dumbbell(); F.only=1
    def pose(s,F,t):
        p=s.legs(F,lerp(-16,30,t)); shoulder(F,p); k=F.kneep.copy(); s.c=V((k.x,k.y+.09,k.z+.080+.130)); q=other(p,**foot(F,.19,s.by+.02-F.ball.y+F.ankle.y+.10,0,0,8)); p.update(wrist=s.c+V((.045,.085,.012)),hd=nrm(-.35,-1,-.1),hl=nrm(.1,-.1,-1),elbow=V((1,.5,-.5)),curl=(52,66,40),r=.0145); shoulder(F,q); h=F.kneep; q.update(wrist=h+V((.0,.17,.095)),hd=nrm(-.05,-1,-.28),hl=X,elbow=V((1,.3,-.4)),curl=(14,20,12),thumb=PALM['thumb']); return s.both(F,p,q)
    def gearpose(s,F,t): gear.along(s.db,s.c,Z)
class RockCalf(BarCalf):
    """on the floor, from the heels with the toes up to the balls of the feet"""
    block=0; lo,hi=-20,36; heel=.052
    def pose(s,F,t):
        a=lerp(s.lo,s.hi,t); r=0 if a<0 else a; fR=rot(X,a); b=s.block; A0=V((.10,F.ankle.y,F.ankle.z+b))
        if a<0: H=V((.10,A0.y+s.heel,b)); A=H+fR@(A0-H); tR=fR
        else: B=V((.10,F.ball.y,F.ball.z+b)); A=B+fR@(A0-B); tR=Matrix.Identity(3)
        L=(F.thigh+F.shin)*.997; H=V((0,F.ankle.y-.03-(.02 if a>0 else -.035)*min(1,abs(a)/20),0)); H.z=A.z+math.sqrt(L*L-(A.y-H.y)**2-(A.x-F.hip.x)**2); ln=lerp(3,0,t)
        p=dict(pelvis=H,pelvisR=rot(X,ln),chestR=rot(X,ln),headR=rot(X,0),ankle=A,footR=fR,toeR=tR,knee=-Y,clav=(0,0)); s.S=shoulder(F,p); s.arms(F,p); D=s.done(F,p); s.check['heel']=a; return D
class SmithToe(SmithFrame,RockCalf):
    """the heels on a block; the toes go down below it and up"""
    block=.10; lo,hi=16,-26; cam=CAM(60,8,1.0,5.9,0); prim=['calves']; sec=[]
    def scene(s,F): measure(F); y=F.ankle.y+.035; gear.box((0,y+.055,s.block/2),(.60,.16,s.block),RB(),None,.010); s.bar=gear.barbell(.18); s.rails(F); s.pose(F,0); s.y=s.g.y
    def pose(s,F,t):
        a=lerp(s.lo,s.hi,t); fR=rot(X,a); b=s.block; A0=V((.10,F.ankle.y,F.ankle.z+b)); H0=V((.10,A0.y+s.heel,b)); A=H0+fR@(A0-H0); L=(F.thigh+F.shin)*.997; H=V((0,F.ankle.y-.01,0)); H.z=A.z+math.sqrt(L*L-(A.y-H.y)**2-(A.x-F.hip.x)**2)
        p=dict(pelvis=H,pelvisR=rot(X,1),chestR=rot(X,1),headR=rot(X,0),ankle=A,footR=fR,toeR=fR,knee=-Y,clav=(0,0)); s.arms(F,p); return s.done(F,p)
    def gearpose(s,F,t): BarCalf.gearpose(s,F,t); s.barp=V((0,s.g.y,s.g.z)); SmithFrame.move(s,F,t)
# ================================================= shoulders, arms, bench
class IncShoulder(InclinePress):
    """arms stay straight; only the shoulders push the bar up"""
    prim=['front_delts','side_delts']; sec=['chest']; lift='first'; gx=.05
    def lock(s,F,t): p=s.body(F); p['clav']=(-2,2); y=shoulder(F,p).y; p['clav']=(-2,lerp(-9,14,t)); return p,shoulder(F,p),y
    def pose(s,F,t): p,S,y=s.lock(F,t); L=reach(F)*.99; gx=F.sh.x+s.gx; y-=.03; bar(F,p,(gx,y,S.z+math.sqrt(L*L-(gx-S.x)**2-(y-S.y)**2)),X,V(s.flare),-6); return s.done(F,p)
class SmithIncShoulder(SmithIncline):
    prim=['front_delts','side_delts']; sec=['chest']; lift='first'; gx=.05; lock=IncShoulder.lock; pose=IncShoulder.pose
class DBIncShoulder(DBIncline):
    prim=['front_delts','side_delts']; sec=['triceps']; lift='first'
    def pose(s,F,t): p=s.body(F); p['clav']=(-2,lerp(-9,14,t)); fk(F,p,nrm(.10,-.05,1),nrm(-.06,-.01,1),X,-6); return s.done(F,p)
class JMPress(ClosePress):
    """half press, half extension: the bar comes to just above the throat, elbows forward"""
    flare=(.35,-1,-.15); cam=CAM(64,14,.66,4.7,.10)
    def pose(s,F,t):
        p=s.body(F); S=shoulder(F,p); gx=F.sh.x-.01; L=reach(F)*.985; top=V((gx,S.y-.04,S.z+math.sqrt(L*L-.04**2))); low=F.chest@V((0,F.front-.115,F.sh.z+.045)); g=top.lerp(V((gx,low.y,low.z)),t); bar(F,p,g,X,V(s.flare),-4); return s.done(F,p)
class RevBench2(ClosePress):
    """palms towards the face"""
    gx=.03; l=-X; low=-.24; flare=(.30,-1,-.8); cam=CAM(56,24,.62,4.8,.10)
    def pose(s,F,t):
        p=s.body(F); S=shoulder(F,p); gx=F.sh.x+s.gx; L=reach(F)*.985; top=V((gx,S.y-.03,S.z+math.sqrt(L*L-s.gx**2-.03**2))); c=F.chest@V((0,F.front-.018,F.sh.z+s.low)); g=top.lerp(V((gx,c.y,c.z)),t); g.y=lerp(top.y,c.y,t**.8); bar(F,p,g,s.l,V(s.flare),-6); return s.done(F,p)
class SkullBehind(Skull):
    """the upper arms lean back, the bar goes down behind the head"""
    tops=(.42,.62); bl=(-10,96); cam=CAM(62,14,.62,4.9,.20)
    def scene(s,F): short(s,F)
    def pose(s,F,t):
        p=s.body(F); p['clav']=(4,0); S=shoulder(F,p); u=nrm(.08,lerp(*s.tops,t),1); e=S+u*F.ua; b=math.radians(lerp(*s.bl,t)); R=F.fa*.985+F.handlen*.84; g=V((.115,e.y+math.sin(b)*R,e.z+math.cos(b)*R)); bar(F,p,g,X,u,-4,V((0,math.sin(b),math.cos(b)))); return s.done(F,p)
class SkullChin(SkullBehind):
    """down to the chin"""
    scene=Press.scene; tops=(.02,-.72); bl=(-3,100); cam=CAM(62,14,.66,4.6,.10)
class BarSpider(SpiderCurl):
    """chest on a steep bench, a bar in hands that hang straight down"""
    sec=[]
    def setup(s,F): measure(F); s.bar=gear.shortbar(.11); s.scene(F)
    def pose(s,F,t): p=s.body(F); fk(F,p,V((.05,-.04,-1)),sag(lerp(6,128,t),.0),-X); return s.done(F,p)
    def gearpose(s,F,t): s.bar.location=V((0,s.p.y,s.p.z))
class Prone(DBBench):
    """face down on a high flat bench; n: height of the pad"""
    lift='first'; pz=.90; cam=CAM(66,8,.86,4.8,.10); long=True
    def setup(s,F): measure(F); s.gears(F); s.scene(F)
    def gears(s,F): s.g=[gear.dumbbell(),gear.dumbbell()]
    def scene(s,F):
        z=s.pz; s.dep=(F.hip.y-F.front)*.97; s.H=V((0,.10,z+s.dep)); y0=s.H.y-(F.sh.z-F.hip.z)-.02; y1=s.H.y+F.thigh*1.05; gear.box((0,(y0+y1)/2,z-.035),(.27,y1-y0,.07),PD(),None,.022); fr=FR(); [(gear.box((0,y,(z-.07)/2),(.07,.07,z-.07),fr),gear.box((0,y,.03),(.60,.08,.06),fr)) for y in(s.H.y-.12,y1-.10)]; gear.box((0,(s.H.y+y1)/2-.10,.05),(.06,y1-s.H.y,.05),fr)
    def body(s,F):
        h=s.H+V((.09,0,0)); A=h+V((.0,(F.thigh+F.shin)*.985,-.02)); return dict(pelvis=s.H,pelvisR=rot(X,90),chestR=rot(X,88),headR=rot(X,72),ankle=A,footR=rot(X,140),toeR=rot(X,140),knee=V((0,.1,-1)),clav=(0,8))
class ProneBar(Prone):
    def gears(s,F): s.bar=gear.shortbar(.11)
    def gearpose(s,F,t): s.bar.location=V((0,s.p.y,s.p.z))
class HighBenchCurl(ProneBar):
    prim=['biceps']; sec=[]
    def pose(s,F,t): p=s.body(F); fk(F,p,V((.06,-.06,-1)),sag(lerp(6,124,t),.0),-X); return s.done(F,p)
class CamberRow(ProneBar):
    """the bar comes up to the bench"""
    prim=['mid_back']; sec=['lats','biceps','neck_traps']; cam=CAM(58,8,.84,4.8,.10)
    def pose(s,F,t):
        p=s.body(F); p['clav']=(0,lerp(9,-9,t)); S=shoulder(F,p); gx=F.sh.x+.10; L=reach(F)*.985; lo=V((gx,S.y,S.z-math.sqrt(L*L-(gx-S.x)**2))); hi=V((gx,S.y+.10,s.pz-.095)); bar(F,p,lo.lerp(hi,t),X,V((.8,.5,1)),0,-Z); return s.done(F,p)
class RaiseOver(BB):
    """straight arms from the thighs to over the head"""
    long=False; plate=.10; prim=['front_delts','side_delts']; sec=[]; cam=CAM(48,6,1.02,4.9); lift='first'
    def scene(s,F): measure(F)
    def pose(s,F,t): p=stand(F,lean=lerp(0,-3,t)); p['clav']=(lerp(0,12,clamp(t*1.3-.3)),0); a=lerp(14,176,t); fk(F,p,sag(a-2,.08),sag(a+3,.02),X); return s.done(F,p)
class DBRaiseOver(Arms):
    prim=['front_delts','side_delts']; sec=[]; cam=CAM(48,6,1.02,4.8)
    def pose(s,F,t): p=s.body(F); p['clav']=(lerp(0,12,clamp(t*1.3-.3)),0); a=lerp(9,176,t); fk(F,p,sag(a-2,.08),sag(a+3,.02),X); return s.done(F,p)
class Bradford(BB):
    """from the front of the neck just over the head to the back of the neck, and back"""
    long=False; plate=.14; prim=['front_delts','side_delts']; sec=['triceps']; cam=CAM(58,8,1.12,4.7); lift='first'; seated=False
    def scene(s,F):
        measure(F)
        if s.seated: s.sz=SEATZ(F); gear.stool(s.sz,0)
    def pose(s,F,t):
        p=seat(F,s.sz,0,0) if s.seated else stand(F,lean=0); p['headR']=rot(X,lerp(-4,12,t)); up=math.sin(math.pi*t); p['clav']=(lerp(1,10,up),lerp(2,-8,t)); S=shoulder(F,p); gx=F.sh.x+.17; a=F.chest@V((0,F.front-.035,F.sh.z+.03)); b=F.chest@V((0,F.h('neck01').y+.110,F.sh.z+.09)); top=F.D['head']@F.h('head'); z=max(lerp(a.z,b.z,t),lerp(a.z,b.z,t)+(top.z+.255-a.z)*min(1,up*1.12)**.75); y=lerp(a.y,b.y,ease01((t-.12)/.76)); bar(F,p,(gx,y,z),X,V((.7,-.15,-1)),-8); return s.done(F,p)
class BradfordSeat(Bradford): seated=True; cam=CAM(58,9,.94,4.5)
class BarRollout(Roller):
    """a loaded bar instead of a wheel"""
    prim=['abs','obliques']; sec=['lower_back','front_delts']; cam=CAM(62,11,.38,5.4,-.10); r=.16
    def scene(s,F): gear.mat_floor(); s.bar=gear.shortbar(s.r); s.pose(F,0)
    def pose(s,F,t):
        k=size(F); kz=.062; a=math.radians(lerp(2,50,t)); H=V((0,.42*k-F.thigh*math.sin(a),kz+F.thigh*.985*math.cos(a))); ln=lerp(getattr(s,'l0',58),84,t); p=dict(pelvis=H,pelvisR=rot(X,lerp(36,66,t)),chestR=rot(X,ln),headR=rot(X,lerp(52,68,t)),ankle=V((.10,.42*k+F.shin*.99,kz+.012)),footR=rot(X,84),toeR=rot(X,84),knee=V((0,-1,-.5)),clav=(lerp(0,8,t),lerp(8,4,t))); S=shoulder(F,p); L=reach(F)*.985; z=s.r-.012; gx=F.sh.x+.03
        if t==0 and S.z-z>L*.97 and ln<80: s.l0=ln+2; return s.pose(F,t)
        g=V((gx,S.y-math.sqrt(max(.0001,L*L-(S.z-z)**2-(S.x-gx)**2)),z)); s.c=V((0,g.y,z)); p.update(grip=g,hl=X,elbow=V((.8,.4,.3)),r=.014,curl=FLAT,hd=(g-S).normalized())
        for _ in range(4): F.solve(p); v=(F.wrp-F.elp).normalized(); p['hd']=V((0,v.y,v.z)).normalized()
        q=other(p); q['grip']=p['grip'].copy(); return s.both(F,p,q)
    def gearpose(s,F,t): s.bar.matrix_world=Matrix.Translation(s.c)@rot(X,-math.degrees((s.c.y)/s.r)).to_4x4()
class WristBench(BB):
    """kneeling behind a flat bench, the forearms on it, only the hands move"""
    long=False; plate=.09; floor=-.012; prim=['forearms']; sec=[]; cam=CAM(56,16,.50,3.9,-.30); lift='first'; up=True; a0,a1=-48,44; z=.40
    def scene(s,F):
        measure(F); gear.mat_floor(); z=s.z; s.y=-.30; gear.box((0,s.y,z-.035),(1.15,.30,.07),PD(),None,.022); [(gear.box((k*.42,s.y,(z-.07)/2),(.06,.06,z-.07),FR()),gear.box((k*.42,s.y,.02),(.06,.36,.04),FR())) for k in(1,-1)]
    def pose(s,F,t):
        kz=.062; W=V((.155,s.y-.165,s.z+.048)); E=W+V((.02,.999,.0))*F.fa; lo,hi=4,75
        for _ in range(18):
            ln=(lo+hi)/2; a=math.radians(16+ln*.35); p=dict(pelvis=V((0,.16+F.thigh*.985*math.sin(a)-.10,kz+F.thigh*.985*math.cos(a))),pelvisR=rot(X,ln*.72),chestR=rot(X,ln),headR=rot(X,ln*.7),ankle=V((.12,.06+F.shin*.985,kz+.012)),footR=rot(X,80),toeR=rot(X,80),knee=V((.03,-1,-.35)),clav=(0,8)); S=shoulder(F,p)
            if S.z-E.z>math.sqrt(max(.0004,(F.ua*.999)**2-(S.x-E.x)**2-min((S.y-E.y)**2,(F.ua*.9)**2))): lo=ln
            else: hi=ln
        dy=S.y-E.y; a=math.radians(lerp(s.a0,s.a1,t)); s.check={}; p.update(wrist=W,hd=V((0,-math.cos(a),math.sin(a))),hl=-X if s.up else X,elbow=E-(S+W)/2,curl=FLAT,r=.014); return s.done(F,p)
class WristBenchDown(WristBench): up=False; a0,a1=-46,38
class DBWristBench(DB): prim=['forearms']; sec=[]; floor=-.012; z=.40; cam=WristBench.cam; lift='first'; up=True; a0,a1=-48,44; scene=WristBench.scene; pose=WristBench.pose
class DBWristBenchDown(DBWristBench): up=False; a0,a1=-46,38
VAR8={'Bench_Press_with_Chains':ChainBench,'Board_Press':BoardPress,'Pin_Presses':PinPress,'Reverse_Band_Bench_Press':RevBench,'Floor_Press_with_Chains':ChainFloor,'Squat_with_Chains':ChainSquat,'Squat_with_Bands':BandSquatBar,'Reverse_Band_Power_Squat':RevSquat,'Box_Squat':BoxSquat,'Box_Squat_with_Chains':ChainBox,'Box_Squat_with_Bands':BandBox,'Reverse_Band_Box_Squat':RevBox,
'Deadlift_with_Chains':ChainPull,'Deadlift_with_Bands':BandPull,'Reverse_Band_Deadlift':RevPull,'Sumo_Deadlift_with_Chains':ChainSumo,'Sumo_Deadlift_with_Bands':BandSumo,'Reverse_Band_Sumo_Deadlift':RevSumo,'Rack_Pull_with_Bands':BandRack,'Good_Morning_off_Pins':PinMorning,
'Deficit_Deadlift':Deficit,'Romanian_Deadlift_from_Deficit':DeficitRDL,'Wide_Stance_Stiff_Legs':WideStiff,'Stiff_Leg_Barbell_Good_Morning':StiffMorning,'Zercher_Squats':Zercher,'Barbell_Hack_Squat':HackBar,'Kneeling_Squat':KneelSquat,'One_Leg_Barbell_Squat':OneLegSquat,'Barbell_Side_Split_Squat':SideSquat,'Weighted_Jump_Squat':BarJump,'Barbell_Side_Bend':BarSideBend,'Seated_Barbell_Twist':BarTwist,
'Barbell_Seated_Calf_Raise':BarSeatCalf,'Dumbbell_Seated_One-Leg_Calf_Raise':DBSeatCalf,'Rocking_Standing_Calf_Raise':RockCalf,'Smith_Machine_Reverse_Calf_Raises':SmithToe,
'Barbell_Incline_Shoulder_Raise':IncShoulder,'Smith_Incline_Shoulder_Raise':SmithIncShoulder,'Dumbbell_Incline_Shoulder_Raise':DBIncShoulder,'JM_Press':JMPress,'Reverse_Triceps_Bench_Press':RevBench2,'Lying_Close-Grip_Barbell_Triceps_Extension_Behind_The_Head':SkullBehind,'Lying_Close-Grip_Barbell_Triceps_Press_To_Chin':SkullChin,'Barbell_Curls_Lying_Against_An_Incline':BarSpider,'Lying_High_Bench_Barbell_Curl':HighBenchCurl,'Lying_Cambered_Barbell_Row':CamberRow,
'Standing_Front_Barbell_Raise_Over_Head':RaiseOver,'Standing_Dumbbell_Straight-Arm_Front_Delt_Raise_Above_Head':DBRaiseOver,'Standing_Bradford_Press':Bradford,'Bradford_Rocky_Presses':BradfordSeat,'Barbell_Ab_Rollout_-_On_Knees':BarRollout,
'Palms-Up_Barbell_Wrist_Curl_Over_A_Bench':WristBench,'Palms-Down_Wrist_Curl_Over_A_Bench':WristBenchDown,'Palms-Up_Dumbbell_Wrist_Curl_Over_A_Bench':DBWristBench,'Palms-Down_Dumbbell_Wrist_Curl_Over_A_Bench':DBWristBenchDown}
VARIATIONS8={'fedb:'+k:v for k,v in VAR8.items()}
