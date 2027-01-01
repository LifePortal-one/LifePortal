"""The sixth hundred, part one: kettlebell lifts that run through stages, and the rest of the Olympic lifts."""
from variations9 import *
from variations6 import _KBPress
# an arm by its directions: upper arm, forearm, thumb to little finger (+X is the arm's own outside)
ARM=dict(swing=((-.20,.50,-.87),(-.24,.50,-.87),(1,0,0)),hang=((.04,-.14,-1),(-.02,-.16,-1),(1,0,0)),out=((.03,-.42,-.90),(-.02,-.50,-.86),(1,0,0)),turn=((.26,-.20,-.95),(-.06,-.88,-.15),(.30,.10,-1)),
    rack=((.30,-.52,-.80),(-.34,-.04,1),(0,-1,0)),mid=((.80,-.50,.02),(-.06,-.06,1),(.75,-.75,0)),over=((.14,-.05,1),(-.04,0,1),(1,-.35,0)),high=((.66,-.62,.06),(-.10,-.80,.30),(.90,.0,-.25)),fall=((.14,-.92,.25),(.02,-.97,.10),(1,0,0)),
    idle=((.20,-.04,-1),(.08,-.18,-1),(0,1,0)),bal=((.52,-.22,-.80),(.40,-.34,-.80),(.2,.9,-.3)),back=((.22,.62,-.76),(.14,.35,-.93),(0,1,0)),star=((1,-.12,.55),(1,-.16,.75),(0,-1,0)),fwd=((.20,-1,.05),(.05,-.90,.45),(1,0,0)),reach=((.16,-.10,1),(.04,-.06,1),(.3,1,0)),dbside=((.16,-.05,-1),(.04,-.10,-1),(.1,1,0)),down=((-.10,-.05,-1),(-.12,-.05,-1),(1,0,0)),swing2=((-.10,.50,-.87),(-.13,.50,-.87),(1,0,0)),side=((.10,.0,-1),(.02,-.05,-1),(.15,1,0)))
UP=dict(y=0,h=.985,ln=2,p=0,p2=0); HINGE=dict(y=.24,h=.80,ln=60,p=0,p2=0); DIP=dict(y=.03,h=.90,ln=1,p=0,p2=0); TOES=dict(y=-.01,h=1.0,ln=-2,p=24,p2=24); CATCH=dict(y=.05,h=.86,ln=5,p=0,p2=0)
TOGETHER=dict(f=0,f2=0,z=0,z2=0); SPLIT=dict(f=-.34,f2=.46,z=0,z2=0,p=0,p2=52,y=.06,h=.84,ln=2)
LOOSE=('star','idle','bal','back','reach','fwd')
class Flow(Two):
    """keys() gives the moments: hips y and h, trunk ln and turn tw, feet f/f2 (forward), z/z2 (up), p/p2 (heel), arms A (left) and B (right) by name.
    What a moment leaves out goes on between the moments around it"""
    lift='cycle'; x=.19; toe=16; hot=(.1,.5); BASE=dict(UP,**TOGETHER,tw=0,up=0,up2=0,A='idle',B='idle'); sym=False
    def setup(s,F):
        measure(F); s.F=F; s.scene(F); tab=[]
        for i,(u,d) in enumerate(s.keys()):
            d=dict(dict(s.BASE,x=s.x) if not i else {},**d)
            if s.sym and 'A' in d: d.update(B=d['A'])
            if s.sym and 'up' in d: d.update(up2=d['up'])
            e={k:v for k,v in d.items() if k not in('A','B')}
            for h in 'AB':
                if h in d: a=ARM[d[h]]; e.update({f'{h}{i}{j}':v for i,w in enumerate(a) for j,v in enumerate(w)}); e[h+'o']=1. if d[h] in LOOSE else 0.
            tab.append((u,e))
        if tab[-1][0]>=1: tab[-1]=(1,dict(tab[0][1],**tab[-1][1]))
        s.K=keys(tab+[(1,tab[0][1])] if tab[-1][0]<1 else tab,False)
    def glow(s,u): a,b=s.hot; return .55+.45*clamp((u-a)/.06)*clamp((b-u)/.08)
    def body(s,F,t):
        k=size(F); K=lambda n:s.K(n,t); L=(F.thigh+F.shin)*.9985; ln,tw=K('ln'),K('tw')
        p=dict(pelvis=V((0,F.ankle.y+K('y')*k,F.ankle.z+K('h')*L)),pelvisR=rot(Z,tw*.4)@rot(X,ln*.9),chestR=rot(Z,tw)@rot(X,ln),headR=rot(Z,tw*.7)@rot(X,ln*.42),knee=V((.34,-1,.1)),clav=(K('up'),0),**foot(F,K('x'),F.ankle.y+K('f')*k,max(0,K('z'))*k,max(0,K('p')),s.toe)); q=other(p,clav=(K('up2'),0),**foot(F,K('x'),F.ankle.y+K('f2')*k,max(0,K('z2'))*k,max(0,K('p2')),s.toe))
        fit(F,p); fit(F,q); m=min(p['pelvis'].z,q['pelvis'].z); p['pelvis'].z=q['pelvis'].z=m; return p,q
    def arm(s,F,p,h,t):
        a=[V([s.K(f'{h}{i}{j}',t) for j in range(3)]) for i in range(3)]; f=a[1].normalized(); l=(a[2]-f*a[2].dot(f)).normalized(); o=clamp(s.K(h+'o',t)); fk(F,p,a[0],f,l,curl=tuple(lerp(x,y,o) for x,y in zip(FLAT,REST['curl'])))
        if o>.5: p['thumb']=REST['thumb']
    def pose(s,F,t): p,q=s.body(F,t); s.arm(F,p,'A',t); s.arm(F,q,'B',t); s.t=t; return s.both(F,p,q)
    def low(s,F,ln,a,z,yb,y=.2,h=.62):
        """hips so that the hand of arm a is at height z over yb (from the ankle)"""
        k=size(F); L=(F.thigh+F.shin)*.9985; a=ARM[a]; l=V(a[2])
        for _ in range(30):
            p=dict(pelvis=V((0,F.ankle.y+y*k,F.ankle.z+h*L)),pelvisR=rot(X,ln*.9),chestR=rot(X,ln),headR=rot(X,ln*.42),knee=V((.34,-1,.1)),clav=(0,0),**foot(F,s.x,F.ankle.y,0,0,s.toe)); fit(F,p); fk(F,p,V(a[0]),V(a[1]),l); F.solve(p); h-=.8*(F.gripp.z-z)/L; y-=.8*(F.gripp.y-F.ankle.y-yb)/k
        return dict(y=y,h=h,ln=ln,p=0,p2=0)
class KB(Flow):
    """one bell in the left hand, or two"""
    sides='L'; prim=['hamstrings']; sec=['glutes','lower_back','quads','neck_traps','side_delts']; cam=CAM(44,8,.96,5.1,-.06)
    def scene(s,F): s.kb=[kettlebell() for _ in s.sides]
    def gearpose(s,F,t): [bellpose(F,o,k) for o,k in zip(s.kb,s.sides)]
def cleaned(a,b,swing='swing',lo=HINGE,end=None):
    """from behind the knees to the shoulder between moments a and b"""
    d=b-a; return [(a,dict(lo,A=swing)),(a+.45*d,dict(TOES,A='out',up=0)),(a+.66*d,dict(y=.01,h=.96,ln=0,p=4,p2=4,A='turn',up=5)),(b,dict(CATCH,h=.93,y=.03,A='rack',up=2))]
def dropped(a,b,swing='swing',lo=HINGE):
    d=b-a; return [(a,dict(UP,A='rack',up=2)),(a+.34*d,dict(UP,ln=4,A='turn',up=2)),(a+.60*d,dict(y=.05,h=.95,ln=16,A='hang',up=0)),(b,dict(lo,A=swing,up=0))]
DRIVE=lambda a,b,c=None:[(a,dict(UP,A='rack',up=2)),(a+.30*(b-a),dict(DIP,A='rack')),(a+.58*(b-a),dict(TOES,A='rack',up=5)),(a+.80*(b-a),dict(A='mid',up=9)),(b,dict(c or UP,A='over',up=12))]
LOWER=lambda a,b:[(a,dict(UP,A='over',up=12)),(a+.5*(b-a),dict(UP,A='mid',up=8)),(a+.86*(b-a),dict(DIP,h=.95,A='rack',up=2)),(b,dict(UP,A='rack',up=2))]
class KBClean(KB):
    def keys(s): return [(0,dict(HINGE,A='swing'))]+cleaned(.06,.36)+[(.44,dict(UP,A='rack')),(.58,dict(UP,A='rack'))]+dropped(.60,.94)
class KBHangClean(KBClean):
    LO=dict(y=.17,h=.84,ln=44,p=0,p2=0)
    def keys(s): return [(0,dict(s.LO,A='hang'))]+cleaned(.08,.38,'hang',s.LO)+[(.46,dict(UP,A='rack')),(.58,dict(UP,A='rack'))]+dropped(.60,.92,'hang',s.LO)
class KBDeadClean(KBClean):
    def keys(s): lo=s.low(s.F,52,'down',.222,-.06); return [(0,dict(lo,A='down'))]+cleaned(.10,.40,'down',lo)+[(.48,dict(UP,A='rack')),(.58,dict(UP,A='rack'))]+dropped(.60,.92,'down',lo)
class KBClean2(KB):
    sides='LR'; sym=True; x=.27; toe=22; prim=['front_delts','side_delts']; sec=['glutes','hamstrings','lower_back','neck_traps','quads']; cam=CAM(36,8,.96,5.1,-.06)
    def keys(s): return [(0,dict(HINGE,A='swing2'))]+cleaned(.06,.36,'swing2')+[(.44,dict(UP,A='rack')),(.58,dict(UP,A='rack'))]+dropped(.60,.94,'swing2')
class KBAltClean(KB):
    """two bells hang; one goes to the shoulder, then the other"""
    sides='LR'; n=96; x=.25; toe=20; hot=(0,1.1); LO=dict(y=.15,h=.86,ln=38,p=0,p2=0); cam=CAM(30,8,.96,5.1,-.06); reps=1
    def keys(s):
        a=[(0,dict(s.LO,A='hang',B='hang'))]+cleaned(.03,.20,'hang',s.LO)+[(.24,dict(UP,A='rack')),(.29,dict(UP,A='rack'))]+dropped(.30,.47,'hang',s.LO)+[(.50,dict(s.LO,A='hang',B='hang',up2=0))]
        b=[]
        for u,d in a[1:-1]: d=dict(d); d['B']=d.pop('A'); d['up2']=d.pop('up',0); b.append((u+.5,d))
        return a+b
class KBBottomClean(KBHangClean):
    """the bell ends upside down above the fist"""
    prim=['forearms']; sec=['biceps','side_delts','hamstrings']
    def gearpose(s,F,t):
        bellpose(F,s.kb[0],'L'); g,d,l,n=hand(F,'L'); w=ease01(clamp((t-.22)/.14))*(1-ease01(clamp((t-.63)/.12)))
        if w>0: a=-Z-l*(-Z).dot(l); a=a.normalized(); c=(Matrix.Rotation(-math.pi*w,3,l)@a); z=-c; s.kb[0].matrix_world=Matrix.Translation(g)@Matrix((l,z.cross(l),z)).transposed().to_4x4()
PRESSKB=dict(prim=['front_delts','side_delts'],sec=['triceps','quads','glutes','calves'])
class KBPushPress(KB):
    prim,sec=PRESSKB.values(); cam=CAM(32,7,1.08,5.5,-.04); hot=(.06,.55); c=None
    def keys(s): return [(0,dict(UP,A='rack',B='idle',up=2))]+DRIVE(.06,.36,s.c)+([(.42,dict(s.c,A='over')),(.52,dict(UP,**TOGETHER,A='over'))] if s.c else [])+[(.60,dict(UP,A='over'))]+LOWER(.62,.86)+[(.90,dict(UP,A='rack'))]
class KBPushPress2(KBPushPress): sides='LR'; sym=True
class KBJerk(KBPushPress): c=CATCH
class KBJerk2(KBJerk): sides='LR'; sym=True
class KBSplitJerk(KBPushPress):
    """the feet jump apart under the bell, then step together"""
    cam=CAM(52,8,1.06,5.7,.0); c=SPLIT
    def keys(s):
        k=KBPushPress.keys(s); u=k[3][0]; k=[(a,dict(d)) for a,d in k]; k[3][1].update(TOGETHER); k[4][1].update(z=.05,z2=.06)
        return k[:-8]+[(.42,dict(SPLIT,A='over')),(.47,dict(f=-.16,z=.04,p=0,f2=.46,p2=52,h=.91,y=.07)),(.52,dict(f=0,z=0,f2=.44,p2=54,z2=0,h=.94,y=.05)),(.56,dict(f2=.2,z2=.04,p2=40)),(.61,dict(UP,**TOGETHER,A='over'))]+LOWER(.66,.88)+[(.91,dict(UP,A='rack'))]
class KBCleanJerk(KB):
    prim,sec=PRESSKB['prim'],['hamstrings','glutes','quads','triceps','lower_back','neck_traps']; n=108; cam=CAM(40,8,1.06,5.6,-.04); hot=(.06,.62)
    def keys(s): return [(0,dict(HINGE,A='swing'))]+cleaned(.04,.24)+[(.29,dict(UP,A='rack'))]+DRIVE(.31,.47,CATCH)+[(.51,dict(CATCH,A='over')),(.57,dict(UP,A='over'))]+LOWER(.61,.75)+dropped(.77,.97)
def snatched(a,b,swing='swing',c=UP):
    d=b-a; return [(a,dict(HINGE,A=swing)),(a+.42*d,dict(TOES,A='out',up=2)),(a+.66*d,dict(y=.01,h=.97,ln=0,p=6,p2=6,A='high',up=8)),(a+.84*d,dict(A='mid',up=10)),(b,dict(c,A='over',up=12))]
def unsnatched(a,b,swing='swing'): d=b-a; return [(a,dict(UP,A='over',up=12)),(a+.34*d,dict(UP,ln=3,A='fall',up=5)),(a+.64*d,dict(y=.06,h=.94,ln=18,A='hang',up=0)),(b,dict(HINGE,A=swing,up=0))]
class KBSnatch(KB):
    prim,sec=PRESSKB['prim'],['hamstrings','glutes','lower_back','neck_traps','calves']; cam=CAM(46,8,1.06,5.6,-.06); sw='swing'; hot=(.06,.44); c=dict(CATCH,h=.94,y=.03)
    def keys(s): return [(0,dict(HINGE,A=s.sw))]+snatched(.06,.40,s.sw,s.c)+[(.47,dict(UP,A='over')),(.58,dict(UP,A='over'))]+unsnatched(.60,.94,s.sw)
class KBSnatch2(KBSnatch): sides='LR'; sym=True; sw='swing2'; x=.27; toe=22; cam=CAM(36,8,1.06,5.6,-.06)
class KBSplitSnatch(KBSnatch):
    c=SPLIT; cam=CAM(56,8,1.02,5.7,.0)
    def keys(s):
        a=snatched(.05,.36,'swing',SPLIT); a[1][1].update(TOGETHER); a[3][1].update(z=.05,z2=.06)
        return [(0,dict(HINGE,A='swing'))]+a+[(.43,dict(SPLIT,A='over')),(.48,dict(f=-.16,z=.04,p=0,f2=.46,p2=52,h=.91,y=.07)),(.53,dict(f=0,z=0,f2=.44,p2=54,z2=0,h=.94,y=.05)),(.57,dict(f2=.2,z2=.04,p2=40)),(.62,dict(UP,**TOGETHER,A='over'))]+unsnatched(.66,.96)
class KBPara(Bell,Solo,_KBPress): sides='L'; cam=CAM(26,6,1.06,4.9)
def pair(p,q,c,a,d,w,ll,lr,pole,curl=(66,80,46),turn=.35,r=.016,palm=.075):
    """both hands at c: a runs from the right hand to the left one, d along the fingers"""
    p.update(wrist=c+a*w-d*palm,hd=(d-a*turn).normalized(),hl=ll,elbow=V(pole),curl=curl,r=r); q.update(wrist=mirror(c-a*w-d*palm),hd=mirror((d+a*turn).normalized()),hl=mirror(lr),elbow=V(pole),curl=curl,r=r); [e.pop('grip',None) for e in(p,q)]
class KBPirate(Two):
    """the bell hangs from both hands and swings up to one side, then to the other, the trunk turning with it"""
    prim=['side_delts','front_delts']; sec=['obliques','abs']; cam=CAM(8,7,.98,5.4); lift='cycle'; w=.040; tn=.30
    def scene(s,F): s.kb=kettlebell()
    def glow(s,u): return .62+.38*abs(math.sin(2*math.pi*u))
    def pose(s,F,t):
        v=math.sin(2*math.pi*t); w=62*v; el=math.radians(-86+88*v*v); p=stand(F,x=.20,toe=14); p.update(chestR=rot(Z,w*.72),pelvisR=rot(Z,w*.34),headR=rot(Z,w*.55),clav=(8*v*v,8)); q=other(p); F.solve(dict(p,wrist=V((.3,0,.8)),hd=-Z,hl=X,elbow=Y)); M=F.chest@V((0,F.sh.y,F.sh.z)); T=rot(Z,w); d=T@V((0,-math.cos(el),math.sin(el))); a=T@X; L=F.arm*.955; c=M+d*(math.sqrt(L*L-F.sh.x**2)+.06); s.c=c; s.d=d; s.a=a; pair(p,q,c,a,d,s.w,a,-a,(1,.3,-.4),turn=s.tn); return s.both(F,p,q)
    def gearpose(s,F,t): z=-(s.d*.8-Z*.2); z=(z-s.a*z.dot(s.a)).normalized(); s.kb.matrix_world=Matrix.Translation(s.c)@Matrix((s.a,z.cross(s.a),z)).transposed().to_4x4()
class KBHalo(Two):
    """the bell, bottom up, goes once around the head"""
    prim=['front_delts','side_delts']; sec=['neck_traps','triceps']; cam=CAM(24,9,1.16,4.7); lift='cycle'; n=72
    def scene(s,F): s.kb=kettlebell(.072)
    def glow(s,u): return .85
    def at(s,t):
        """angle around the head (0 in front), height over the shoulders, and how far the arms are stretched up"""
        return 360*(t-.07*math.sin(2*math.pi*t)*0),0
    def pose(s,F,t):
        k=size(F); th,e=s.at(t); a=math.radians(th); back=.5-.5*math.cos(a); p=stand(F,x=.17); q=other(p); up=6+7*back; p['clav']=(up+4*math.sin(a),2); q['clav']=(up-4*math.sin(a),2); N=V((0,F.h('head').y-.02,F.sh.z+.0)); rx,ry=.27*k,(.25 if back<.5 else .25)*k
        z=lerp(.015,.15,back**.7)*k; c=N+V((rx*math.sin(a),-ry*math.cos(a)+.015*back,z+e*.40*k)); tl=V((math.cos(a)*(1 if back<.5 else 1),math.sin(a),0)); sw=math.sin(a); ax=V((1,.75*sw,0)).normalized(); s.c=c; s.ax=ax
        d=nrm(0,lerp(-.75,.45,back),lerp(.65,.60,back*(1-e))+e*.6); pair(p,q,c,ax,d,.052,V((0,-d.z,d.y)),V((0,-d.z,d.y)),(1,lerp(-.1,-.75,back),lerp(-.9,.75,back)),turn=.45,palm=.085); s.b=back; [ease(F,v,46,.085) for v in(q,p)]; return s.both(F,p,q)
    def gearpose(s,F,t): z=-(rot(X,lerp(0,-30,s.b))@Z); x=(s.ax-z*s.ax.dot(z)).normalized(); s.kb.matrix_world=Matrix.Translation(s.c-z*.012)@Matrix((x,z.cross(x),z)).transposed().to_4x4()
class KBHaloUp(KBHalo):
    """half way round it stops behind the head and the elbows straighten"""
    n=96; prim=['triceps','side_delts']; sec=['front_delts','neck_traps']; cam=CAM(40,8,1.24,5.0); H=keys([(0,dict(a=0,e=0)),(.06,dict(a=0,e=0)),(.34,dict(a=180,e=0)),(.38,dict(a=180,e=0)),(.52,dict(a=180,e=1)),(.57,dict(a=180,e=1)),(.70,dict(a=180,e=0)),(.73,dict(a=180,e=0)),(1,dict(a=360,e=0))],False)
    def at(s,t): return s.H('a',t),s.H('e',t)
class KBOverTri(OverheadDB):
    """the bell hangs behind the head from its handle"""
    def setup(s,F): s.kb=kettlebell(.075); s.scene(F)
    def gearpose(s,F,t): g,d,l,n=hand(F,'L'); c=V((0,g.y,g.z)); z=(Z*.9-s.d*.25*(1-s.t)).normalized(); z=V((0,z.y,z.z)).normalized(); s.kb.matrix_world=Matrix.Translation(c)@Matrix((X,z.cross(X),z)).transposed().to_4x4()
class Renegade(Two):
    """a high plank on two bells; one is rowed to the ribs, then the other"""
    floor=-.012; prim=['mid_back']; sec=['lats','abs','biceps','triceps']; cam=CAM(56,16,.38,5.0,.04); lift='cycle'; span=.58
    halves=Duo.halves; glow=Duo.glow
    def scene(s,F): gear.mat_floor(); s.kb=[kettlebell(),kettlebell()]; s.p0=None
    def pose(s,F,u):
        st=dict(clav=(-2,2),wrist=V((.3,-.5,.3)),hd=-Z,hl=Y,elbow=Y)
        if s.p0 is None: s.p0=level(F,.216+reach(F)*.99,.90,66,st)[0]; s.m=[None,None]
        a,b=s.halves(u); w=5*(a-b); p=dict(s.p0); R=p['chestR']; p['chestR']=rot(Y,-w)@R; p['pelvisR']=rot(Y,-w*.5)@p['pelvisR']; q=other(p)
        for e,v in((p,a),(q,b)): e['clav']=(-2,lerp(4,-9,v)); fk(F,e,vslerp(nrm(.03,-.0,-1),nrm(.30,.86,.42),v),vslerp(nrm(.0,.0,-1),nrm(-.02,-.06,-1),v),Y)
        return s.both(F,p,q)
    def gearpose(s,F,t):
        for o,k in zip(s.kb,'LR'): bellpose(F,o,k)
class KBWindmill2(KBWindmill):
    """a second bell in the low hand"""
    def scene(s,F): s.kb2=kettlebell(); KBWindmill.scene(s,F)
    def both(s,F,p,q): q.update(curl=FLAT); q.pop('thumb',None); return Two.both(s,F,p,q)
    def gearpose(s,F,t): bellpose(F,s.kb,'L'); bellpose(F,s.kb2,'R')
class KBWindmillBack(KBWindmill):
    """the free hand stays behind the back"""
    cam=CAM(16,7,.98,5.2,0,.02)
    def both(s,F,p,q): F.solve(dict(q,wrist=V((.3,0,.8)),hd=-Z,hl=X,elbow=Y)); R=q['chestR']; q.pop('grip',None); q.update(wrist=F.chest@V((.06,F.back+.040,F.sh.z-.33)),hd=R@nrm(-1,.10,.10),hl=R@nrm(-.1,0,1),elbow=R@V((1,.5,-.3)),curl=(22,28,18),thumb=REST['thumb']); return Two.both(s,F,p,q)
class KBBentPress(KBWindmill):
    """the trunk leans away under the bell until the arm is straight, then stands up with it"""
    prim=['obliques']; sec=['front_delts','side_delts','triceps','glutes']; lift='cycle'; n=96; cam=CAM(10,7,1.04,5.5,0,.0); B=keys([(0,dict(a=0,e=0)),(.06,dict(a=0,e=0)),(.36,dict(a=58,e=1)),(.41,dict(a=58,e=1)),(.60,dict(a=0,e=1)),(.68,dict(a=0,e=1)),(.90,dict(a=0,e=0)),(1,dict(a=0,e=0))],False)
    def glow(s,u): return .55+.45*clamp((u-.06)/.08)*clamp((.62-u)/.08)
    def pose(s,F,t):
        s.e=clamp(s.B('e',t)); return KBWindmill.pose(s,F,s.B('a',t)/80)
    def both(s,F,p,q):
        e=s.e; p['clav']=(lerp(0,12,e),0); m=nrm(.95,-.15,-.05); u=vslerp(nrm(.55,-.10,-.80),m,e*2) if e<.5 else vslerp(m,nrm(.04,0,1),e*2-1); f=vslerp(nrm(-.16,-.06,1),nrm(0,0,1),e); [p.pop(k,None) for k in('grip',)]; fk(F,p,u,f,vslerp(nrm(.2,-1,0),nrm(1,-.4,0),e)); return Two.both(s,F,p,q)
class KBPistol(Two):
    """on the left leg, the other one straight in front; the bell close to the chest"""
    prim=['quads']; sec=['glutes','hamstrings','calves']; cam=CAM(60,8,.80,4.9,-.14); lift='up'
    def scene(s,F): s.kb=kettlebell(.075); F.only=0
    def pose(s,F,t):
        p=bent(F,lerp(174,52,t),lerp(2,34,t),lambda F,p:shoulder(F,p).y-.05,x=.03,toe=4,tilt=.95,head=.3); p['pelvis'].x=-.055; p['ankle'].x=.03; p['clav']=(0,8); q=other(p); h=p['pelvis']+p['pelvisR']@V((-F.hip.x,0,0)); a=math.radians(lerp(20,lerp(74,88,t),ease01(t*1.3))); A=h+V((-.02,-math.sin(a),-math.cos(a)))*(F.thigh+F.shin)*.985; A.z=max(A.z,.13); f=-math.degrees(a)+10; q.update(ankle=mirror(A),footR=rot(X,f),toeR=rot(X,f),knee=V((0,-.5,1)))
        F.solve(dict(p,wrist=V((.3,0,.8)),hd=-Z,hl=X,elbow=Y)); R=p['chestR']; c=F.chest@V((0,F.front-.135,F.sh.z-.115)); s.c=c; s.R=R; d=R@nrm(0,-.35,.9); pair(p,q,c,X,d,.058,R@nrm(0,-.9,-.35),R@nrm(0,-.9,-.35),(.45,-.1,-1),turn=.30,palm=.08); [ease(F,v,46,.08) for v in(q,p)]; return s.both(F,p,q)
    def gearpose(s,F,t): s.kb.matrix_world=Matrix.Translation(s.c+s.R@V((0,-.01,.055)))@s.R.to_4x4()
class KBLegOver(KBFloorOne):
    """the knee on the working side crosses over, so the hips turn and the arm goes lower"""
    cam=CAM(40,22,.30,4.8,.0); prim=['chest']; sec=['triceps','front_delts']
    def two(s,F,p,q):
        p['pelvisR']=p['pelvisR']@rot(Z,-26); q['pelvisR']=_M9@p['pelvisR']@_M9; h=p['pelvis']+p['pelvisR']@V((F.hip.x,0,0)); k=h+nrm(-.62,-.62,.55)*F.thigh*.99; A=k+nrm(-.25,-.55,-.82)*F.shin*.99; A.z=max(A.z,F.ankle.z+.01); m=(h+A)/2; p.update(ankle=A,footR=rot(Z,-22),toeR=rot(Z,-22),knee=(k-m)+V((0,0,.01))); h2=q['pelvis']+q['pelvisR']@V((F.hip.x,0,0)); B=h2+nrm(.10,-1,-.02)*(F.thigh+F.shin)*.99; B.z=F.ankle.y*0+.075; q.update(ankle=B,footR=rot(X,-84)@rot(Z,8),toeR=rot(X,-84)@rot(Z,8),knee=V((.1,0,1))); return KBFloorOne.two(s,F,p,q)
_M9=Matrix.Diagonal((-1,1,1))
# ================================================= Olympic lifts from other starts, and with split feet
class Split(Oly):
    """key sp: 0 feet together, 1 apart, the left one in front; sf and sb: how far each has come"""
    cam=CAM(60,8,1.08,6.3,.0); FR,BK=-.34,.46
    def keys(s): return []
    def setup(s,F):
        k0=s.keys
        def full():
            m={}
            for u,d in k0(): m.setdefault(round(u,4),{}).update(d)
            t=sorted(m.items()); t[0][1].update({n:t[0][1].get(n,0) for n in('sf','sb','zf','zb')}); t[-1][1].update({n:t[-1][1].get(n,0) for n in('sf','sb','zf','zb')}); return t
        s.keys=full; s.sp=lambda n:0.; Oly.setup(s,F); s.sp=lambda n:s.K(n,s.u)
    def trunk(s,F,y,h,ln,p,up=0):
        k=size(F); q=Oly.trunk(s,F,y,h,ln,p,up); sf,sb,zf,zb=[clamp(s.sp(n)) for n in('sf','sb','zf','zb')]
        if max(sf,sb,zf,zb)<1e-4: s.back=None; return q
        q.update(foot(F,.13,F.ankle.y+s.FR*sf*k,zf*k,max(0,p)*(1-sf),8)); s.back=foot(F,.13,F.ankle.y+s.BK*sb*k,zb*k,lerp(max(0,p),54,sb),6); b=dict(q,**s.back); fit(F,q); fit(F,b); z=min(q['pelvis'].z,b['pelvis'].z); q['pelvis'].z=z; return q
    def pose(s,F,t): s.u=t; return Oly.pose(s,F,t)
    def end(s,F,p):
        if s.back is None: return BB.done(s,F,p)
        q=dict(p,**s.back); D=F.solve2(p,q); s.barn=D['wrist.L'].to_3x3()@F.hn; s.chk(F,p); s.check['oleg']=1000*F.other['legres']; return D
LAND=dict(y=.07,h=.80,ln=0,p=0,sf=1,sb=1,zf=0,zb=0); HOP=dict(sf=.5,sb=.5,zf=.05,zb=.06); FEET=dict(sf=0,sb=0,zf=0,zb=0)
STEP=lambda u,d:[(u,dict(LAND,**d)),(u+.045,dict(sf=.45,zf=.04,sb=1,y=.08,h=.89)),(u+.085,dict(sf=0,zf=0,sb=.95,zb=0,y=.05,h=.93)),(u+.125,dict(sb=.45,zb=.045,h=.965,y=.02)),(u+.165,dict(FEET,**UPR,**d))]
class SplitJerk(Split):
    prim=['quads']; sec=['front_delts','side_delts','triceps','glutes','hamstrings']; hot=(.06,.40)
    def keys(s): return [(0,dict(RACKED,**UPR,**FEET)),(.06,dict(UPR)),(.15,dict(RACKED,y=.03,h=.90,ln=1,p=0)),(.21,dict(y=0,h=1.0,ln=0,p=28,**FEET))]+s.press(.19,.12)+[(.25,HOP),(.31,dict(LAND)),(.38,dict(LAND))]+STEP(.40,OVER)+[(.64,dict(OVER,**UPR))]+s.unpress(.66,.15)+[(.66,UPR),(.81,dict(y=.02,h=.95,ln=1)),(.90,UPR),(1,dict(RACKED,**UPR))]
class JerkBalance(Split):
    """already half in the split; a step forward under the bar"""
    prim=['front_delts','side_delts']; sec=['quads','triceps','glutes','hamstrings']; hot=(.06,.42); H0=dict(y=.05,h=.935,ln=0,p=0,sf=.38,sb=.55,zf=0,zb=0)
    def keys(s): return [(0,dict(RACKED,**s.H0)),(.06,dict(s.H0)),(.16,dict(s.H0,h=.88)),(.22,dict(s.H0,h=.945))]+s.press(.20,.13)+[(.27,dict(sf=.7,zf=.05,sb=.6)),(.33,dict(LAND)),(.48,dict(LAND)),(.55,dict(sf=.7,zf=.04,sb=.8,h=.88)),(.62,dict(s.H0,**OVER)),(.66,dict(s.H0))]+s.unpress(.66,.16)+[(.92,s.H0),(1,dict(RACKED,**s.H0))]
class SplitClean(Split):
    prim=['quads']; sec=['hamstrings','glutes','lower_back','neck_traps','calves','front_delts']; cam=CAM(60,8,.94,5.9,.0)
    def keys(s): r=s.rack(.30,False); return [(0,dict(s.FL,**FEET))]+s.pull(.06,.30)+[(.30,FEET)]+r[:1]+[(r[0][0],HOP)]+[(u,{k:v for k,v in d.items() if k not in('y','h','ln','p')}) for u,d in r[1:]]+[(.385,LAND),(.43,dict(RACKED))]+STEP(.45,RACKED)+s.unrack(.68,s.down(.91,.98))
class SplitSnatch(Split):
    wide=True; prim=['hamstrings']; sec=['quads','glutes','lower_back','neck_traps','front_delts','side_delts']
    def keys(s): r=s.up(.29,False); return [(0,dict(s.FL,**FEET))]+s.pull(.05,.29)+[(.29,FEET)]+r[:1]+[(r[0][0],HOP)]+[(u,{k:v for k,v in d.items() if k not in('y','h','ln','p')}) for u,d in r[1:]]+[(.39,LAND),(.44,dict(OVER))]+STEP(.46,OVER)+s.drop(.68,s.down(.91,.98))
class CleanJerk(Split):
    """the whole lift: floor, shoulders, overhead with split feet"""
    n=120; prim=['front_delts','side_delts']; sec=['quads','glutes','hamstrings','lower_back','triceps','neck_traps']; hot=(.05,.58)
    def keys(s):
        c=lambda u:u*.62; f=lambda L:[(c(u),d) for u,d in L]; a=f([(0,dict(s.FL,**FEET))]+s.pull(.05,.29)+s.rack(.29,True)+[(.47,dict(RACKED,y=.17,h=.55,ln=19))])+[(.37,dict(RACKED,**UPR)),(.40,dict(RACKED,**UPR))]
        j=[(.445,dict(RACKED,y=.03,h=.90,ln=1,p=0)),(.475,dict(y=0,h=1.0,ln=0,p=28,**FEET))]+s.press(.465,.075)+[(.50,HOP),(.54,dict(LAND)),(.58,LAND)]
        st=[(.585+(u-.40)*.62,d) for u,d in STEP(.40,OVER)]; return a+j+st+s.unpress(.72,.09)+[(.72,UPR),(.81,dict(y=.02,h=.96,ln=1))]+[(.83+(u-.66)*.50,d) for u,d in s.unrack(.66,s.down(.89,.98))[:-1]]+[(1,s.FL)]
class Blocks:
    """the bar starts on two boxes, a little below the knees"""
    def setup(s,F):
        super().setup(F); s.pose(F,0); w=gear.mat('Wood',(.50,.33,.17),.6); z=s.barp.z-s.plate; [gear.box((k*.76,s.barp.y,z/2),(.30,.52,z),w,None,.008) for k in(1,-1)]
class LowHangSnatch(PowerSnatch):
    """from below the knees"""
    deep=True; prim=['hamstrings']; sec=['quads','glutes','lower_back','neck_traps','front_delts','side_delts']
    def keys(s): return [(0,s.KN),(.06,s.KN)]+s.pull(-.05,.27)[2:]+s.up(.27,s.deep)+[(.47,s.catch()),(.60,dict(OVER,**UPR))]+s.drop(.68,[(.94,s.KN),(1,s.KN)])
class SnatchBlocks(Blocks,LowHangSnatch): prim=['quads']; sec=['hamstrings','glutes','lower_back','neck_traps','front_delts','side_delts']
class PowerSnatchBlocks(SnatchBlocks): deep=False
class CleanBlocks(Blocks,LowHangClean): pass
class PowerCleanBlocks(CleanBlocks):
    prim=['hamstrings']; sec=['quads','glutes','lower_back','neck_traps','calves','front_delts']
    def keys(s): return [(0,s.KN),(.07,s.KN)]+s.pull(-.04,.27)[2:]+s.rack(.27,False)+[(.43,dict(RACKED,y=.06,h=.84,ln=7)),(.54,dict(RACKED,**UPR))]+s.unrack(.64,[(.90,s.KN),(1,s.KN)])
class SnatchBalance(PushPressBack):
    """from the back of the neck the body drops under the bar into a deep squat"""
    wide=True; prim=['quads']; sec=['glutes','hamstrings','front_delts','side_delts','triceps']; cam=CAM(40,8,1.06,6.3,.0); hot=(.05,.62); drive=False; plate=.20
    def setup(s,F): PushPressBack.setup(s,F); s.NB=s.NB
    def keys(s):
        B=dict(s.NB); deep=dict(OVER,ey=.1,ez=-1,y=.17,h=.53,ln=25,p=0,by=.10); a=[(0,dict(B,**UPR)),(.06,dict(B,**UPR))]
        a+=[(.14,dict(B,y=.03,h=.90,ln=1,p=0)),(.20,dict(B,y=0,h=1.0,ln=0,p=26))] if s.drive else [(.14,dict(B,y=.02,h=.95,ln=1,p=0))]
        return a+[(.26,dict(by=.085,ov=.55,ha=-172,ex=.8,ey=.1,ez=-1,up=8,p=0,y=.08,h=.80,ln=10)),(.34,deep),(.43,deep),(.60,dict(OVER,ey=.1,ez=-1,**UPR)),(.66,dict(OVER,ey=.1,ez=-1,**UPR)),(.78,dict(by=.085,ov=.45,ha=-172,ex=.8,ey=.1,ez=-1,y=0,h=.975,ln=0)),(.88,dict(B,y=.02,h=.94,ln=1)),(.94,dict(B,**UPR)),(1,dict(B,**UPR))]
class HeavingBalance(SnatchBalance): drive=True
class JerkDip(PushPress):
    """only the dip and the drive; the bar stays on the shoulders"""
    prim=['quads']; sec=['glutes','calves','abs']; cam=CAM(44,7,.96,5.3,-.0); hot=(.10,.55)
    def keys(s): d=dict(RACKED,y=.05,h=.84,ln=2,p=0); return [(0,dict(RACKED,**UPR)),(.10,UPR),(.34,d),(.40,d),(.56,dict(y=0,h=1.0,ln=0,p=24)),(.62,dict(y=0,h=1.0,ln=0,p=24)),(.74,dict(UPR)),(1,dict(RACKED,**UPR))]
class RackDelivery(PushPress):
    """from a high pull the elbows whip around and the bar lands on the shoulders"""
    prim=['front_delts','side_delts']; sec=['forearms','neck_traps']; cam=CAM(44,7,1.10,4.8,-.05); hot=(.06,.50); plate=.13; long=False
    def keys(s): a=dict(by=-.20,bz=-.30,ha=-4,ex=1,ey=0,ez=.55,up=7,rk=0,ov=0,**UPR); return [(0,a),(.08,a),(.20,dict(by=-.17,bz=-.04,ha=-95,ex=1,ey=-.7,ez=-.35,rk=.5,up=6)),(.32,RACKED),(.52,RACKED),(.68,dict(by=-.17,bz=-.04,ha=-95,ex=1,ey=-.7,ez=-.35,rk=.5,up=6)),(.80,a),(1,a)]
class SquatJerk(PushPress):
    """the bar is driven up and caught in a full squat"""
    prim=['quads']; sec=['glutes','hamstrings','front_delts','side_delts','triceps','calves']; cam=CAM(42,8,1.06,6.1,-.0); hot=(.06,.58)
    def keys(s): deep=dict(OVER,y=.16,h=.54,ln=22,p=0,by=.085); return [(0,dict(RACKED,**UPR)),(.06,UPR),(.15,dict(RACKED,y=.03,h=.90,ln=1,p=0)),(.21,dict(y=0,h=1.0,ln=0,p=28))]+s.press(.19,.12)[:-1]+[(.27,dict(y=.07,h=.82,ln=8,p=0)),(.34,deep),(.42,deep),(.58,dict(OVER,**UPR))]+s.unpress(.66,.15)+[(.66,UPR),(.81,dict(y=.02,h=.95,ln=1)),(.90,UPR),(1,dict(RACKED,**UPR))]
class Frankenstein(FrontSquat):
    """the bar lies on the shoulders by itself, the arms stay straight in front"""
    prim=['quads']; sec=['glutes','hamstrings','abs']; cam=CAM(44,8,.86,4.9,-.08)
    def pose(s,F,t): p=s.legs(F,t); p['clav']=(5,7); fk(F,p,nrm(-.05,-1,.13),nrm(-.05,-1,.10),X); p.update(REST); p['curl']=(6,8,6); D=s.done(F,p); s.barp=F.chest@V((0,F.sh.y-.074,F.sh.z+.072)); return D
VAR10={'One-Arm_Kettlebell_Clean':KBClean,'Kettlebell_Hang_Clean':KBHangClean,'Kettlebell_Dead_Clean':KBDeadClean,'Two-Arm_Kettlebell_Clean':KBClean2,'Alternating_Hang_Clean':KBAltClean,'Bottoms-Up_Clean_From_The_Hang_Position':KBBottomClean,'One-Arm_Kettlebell_Push_Press':KBPushPress,'Double_Kettlebell_Push_Press':KBPushPress2,'One-Arm_Kettlebell_Jerk':KBJerk,'Two-Arm_Kettlebell_Jerk':KBJerk2,'One-Arm_Kettlebell_Split_Jerk':KBSplitJerk,'One-Arm_Kettlebell_Clean_and_Jerk':KBCleanJerk,
'One-Arm_Kettlebell_Snatch':KBSnatch,'Double_Kettlebell_Snatch':KBSnatch2,'One-Arm_Kettlebell_Split_Snatch':KBSplitSnatch,'One-Arm_Kettlebell_Para_Press':KBPara,'Kettlebell_Pirate_Ships':KBPirate,'Kettlebell_Halo':KBHalo,'Kettlebell_Halo_With_Overhead_Extension':KBHaloUp,'Kettlebell_Overhead_Triceps_Extension':KBOverTri,'Alternating_Renegade_Row':Renegade,'Double_Kettlebell_Windmill':KBWindmill2,'Advanced_Kettlebell_Windmill':KBWindmillBack,'Bent_Press':KBBentPress,'Kettlebell_Pistol_Squat':KBPistol,'Leg-Over_Floor_Press':KBLegOver,
'Split_Jerk':SplitJerk,'Jerk_Balance':JerkBalance,'Split_Clean':SplitClean,'Split_Snatch':SplitSnatch,'Clean_and_Jerk':CleanJerk,'Hang_Snatch_-_Below_Knees':LowHangSnatch,'Snatch_from_Blocks':SnatchBlocks,'Power_Snatch_from_Blocks':PowerSnatchBlocks,'Clean_from_Blocks':CleanBlocks,'Power_Clean_from_Blocks':PowerCleanBlocks,'Snatch_Balance':SnatchBalance,'Heaving_Snatch_Balance':HeavingBalance,'Jerk_Dip_Squat':JerkDip,'Rack_Delivery':RackDelivery,'Squat_Jerk':SquatJerk,'Frankenstein_Squat':Frankenstein}
VARIATIONS10={'fedb:'+k:v for k,v in VAR10.items()}
