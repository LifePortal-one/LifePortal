"""The fifth hundred, part two: Olympic lifts, dumbbells, cables and body weight."""
from variations8 import *
from moves import HangClean,Two,keys,fit,foot,other,size
from exercises import Plank,PushUp,prone,level
# ================================================= Olympic lifts
DOWN=dict(bz=-1,by=-.13,ha=0,ex=.7,ey=.5,ez=-.2,ov=0,rk=0,up=0)
RACKED=dict(by=-.075,bz=.045,ha=-128,ex=.35,ey=-1,ez=-.4,ov=0,rk=1,up=5)
OVER=dict(bz=.045,by=.02,ha=-176,ex=1,ey=-.3,ez=-.2,ov=1,rk=0,up=11)
STAND=dict(y=0,h=.985,ln=3,p=0)
UPR=dict(y=0,h=.985,ln=0,p=0)
class Oly(HangClean):
    """keys() gives the moments; ov: 1 = straight arms overhead, rk: 1 = lying on the shoulders with open hands.
    lift='cycle'; the body heights of the floor and knee positions are found so that the bar is where it should be"""
    dx=.055; wide=False; n=72; prim=['hamstrings']; sec=['glutes','quads','lower_back','neck_traps','calves','front_delts']; cam=CAM(56,8,.94,5.9,-.05); hot=(.12,.45)
    def setup(s,F):
        BB.setup(s,F); measure(F)
        s.rf=.975
        if s.wide: s.dx=.255*size(F)**1.6; s.rf=.962
        A=F.ankle.y; s.FL=s.hang(F,50 if not s.wide else 56,.225,A-.125,.045); s.KN=s.hang(F,48 if not s.wide else 54,F.ankle.z+F.shin-.01,A-.095,.045); s.K=keys(s.keys(),False)
    def trunk(s,F,y,h,ln,p,up=0):
        k=size(F); L=(F.thigh+F.shin)*.9985; q=dict(pelvis=V((0,F.ankle.y+y*k,F.ankle.z+h*L)),pelvisR=rot(X,ln*.85),chestR=rot(X,ln),headR=rot(X,ln*.35),knee=V((.30,-1,.1)),clav=(up,0),**foot(F,.13,F.ankle.y,0,max(0,p),14)); fit(F,q); return q
    def hang(s,F,ln,z,yb,by):
        k=size(F); y,h=.2,.7; L=(F.thigh+F.shin)*.9985; R=reach(F)*s.rf
        for _ in range(30): S=shoulder(F,s.trunk(F,y,h,ln,0)); d=math.sqrt(R*R-s.dx**2-(by*k)**2); h-=.8*(S.z-d-z)/L; y-=.8*(S.y+by*k-yb)/k
        return dict(DOWN,y=y,h=h,ln=ln,p=0,by=by)
    def glow(s,u): a,b=s.hot; return .55+.45*clamp((u-a)/.06)*clamp((b-u)/.08)
    def pose(s,F,t):
        k=size(F); K=lambda n:s.K(n,t); p=s.trunk(F,K('y'),K('h'),K('ln'),K('p'),K('up')); ov,rk=clamp(K('ov')),clamp(K('rk')); S=shoulder(F,p); gx=F.sh.x+s.dx; R=reach(F)*s.rf; dy=K('by')*k; r=math.sqrt(R*R-(gx-S.x)**2-dy*dy); f=K('bz'); g=V((gx,S.y+dy,S.z+lerp(f*r if f<0 else f,r,ov)))
        p['headR']=p['headR']@rot(X,-9*math.sin(math.pi*ov)); h=K('ha'); hd=sag(h); p.update(grip=g,hl=X,hd=hd,elbow=V((K('ex'),K('ey'),K('ez'))),curl=FLAT if rk<.05 else tuple(lerp(a,b,rk) for a,b in zip(FLAT,(40,66,44))),r=.014)
        if rk>.01:
            F.solve(p); p.pop('grip'); w=rk*rk*(3-2*rk); R=p['chestR']; p['wrist']=F.wrp.lerp(F.chest@V((F.sh.x+.055,F.sh.y-.150,F.sh.z+.012)),w); p['hd']=hd.lerp(R@nrm(-.05,.80,.60),w).normalized(); p['elbow']=p['elbow'].lerp(R@V((.30,-1,-.45)),w); ease(F,p,52,.06)
        else:
            m=lerp(62,38,clamp(-h/60))
            for _ in range(8):
                F.solve(p); f=(F.wrp-F.elp).normalized(); a=math.degrees(p['hd'].angle(f))
                if a<=m: break
                v=vslerp(p['hd'],f,(a-m+1)/a); p['hd']=V((0,v.y,v.z)).normalized()
        D=s.end(F,p); s.barp=V((0,g.y,g.z)); return D
    def end(s,F,p): return BB.done(s,F,p)
    # ---- pieces: moments from u0 on
    def pull(s,u0,u1,wide=False):
        """from the floor to standing tall on the toes"""
        d=u1-u0; return [(u0,s.FL),(u0+.42*d,s.KN),(u0+.68*d,dict(y=.13,h=.90,ln=36,p=0,by=-.0,bz=-1,ha=0,ex=.7,ey=.5,ez=-.2,up=0)),(u1,dict(y=-.02,h=1.0,ln=-4,p=36,by=-.15,bz=-.93,ha=0,ex=1,ey=.1,ez=.2,up=7.5,ov=0,rk=0))]
    def rack(s,u,deep): return [(u+.045,dict(y=.0,h=.94,ln=0,p=16,by=-.21,bz=-.40,ha=-4,ex=1,ey=0,ez=.55,up=7,rk=0)),(u+.09,dict(y=.03 if not deep else .08,h=.88 if not deep else .78,ln=4,p=0,by=-.17,bz=-.04,ha=-95,ex=1,ey=-.7,ez=-.35,rk=.5)),(u+.13,dict(RACKED,y=.06 if not deep else .14,h=.84 if not deep else .60,ln=7 if not deep else 15,p=0))]
    def unrack(s,u,end): return [(u,dict(RACKED,**UPR)),(u+.06,dict(y=.02,h=.965,ln=-1,by=-.19,bz=-.10,ha=-85,ex=1,ey=-.6,ez=-.3,rk=.42)),(u+.11,dict(y=.03,h=.95,ln=2,by=-.20,bz=-.45,ha=-4,ex=1,ey=.1,ez=.3,up=4,rk=0)),(u+.16,dict(y=.05,h=.94,ln=14,by=-.12,bz=-1,ha=0,ex=.7,ey=.5,ez=-.2,up=0,rk=0))]+end
    def down(s,a,b): return [(a,s.KN),(b,s.FL),(1,s.FL)]
    def up(s,u,deep):
        """the bar flies overhead from the pull and is caught"""
        return [(u+.045,dict(y=.0,h=.95,ln=0,p=16,by=-.20,bz=-.42,ha=-5,ex=1,ey=0,ez=.5,up=7,ov=0)),(u+.085,dict(y=.05,h=.88,ln=6,p=0,by=-.18,bz=-.05,ha=-95,ex=1,ey=-.4,ez=.0,ov=.12)),(u+.115,dict(by=-.10,ha=-155,ov=.70)),(u+.145,dict(OVER,**(dict(y=.06,h=.84,ln=9,p=0,by=.05) if not deep else dict(y=.17,h=.53,ln=25,p=0,by=.10))))]
    def drop(s,u,end): return [(u,dict(OVER,**UPR)),(u+.05,dict(by=-.10,ha=-155,ov=.70)),(u+.085,dict(y=.02,h=.96,ln=0,by=-.19,bz=-.05,ha=-95,ex=1,ey=-.4,ez=0,ov=.10,up=6)),(u+.12,dict(y=.03,h=.95,ln=3,by=-.20,bz=-.45,ha=-5,ex=1,ey=.1,ez=.3,ov=0,up=4)),(u+.165,dict(y=.05,h=.94,ln=14,by=-.12,bz=-1,ha=0,ex=.7,ey=.5,ez=-.2,up=0))]+end
    def press(s,u,d):
        """from the shoulders to straight arms"""
        return [(u,RACKED),(u+.35*d,dict(by=-.13,bz=.05,ha=-150,ex=.6,ey=-.8,ez=-.6,rk=.0,ov=.22)),(u+.70*d,dict(by=-.09,ha=-170,ex=.9,ey=-.5,ez=-.4,ov=.74)),(u+d,OVER)]
    def unpress(s,u,d): return [(u,OVER),(u+.35*d,dict(by=-.09,ha=-170,ex=.9,ey=-.5,ez=-.4,ov=.68,rk=0)),(u+.68*d,dict(by=-.13,bz=.05,ha=-150,ex=.6,ey=-.8,ez=-.6,rk=.0,ov=.18)),(u+d,RACKED)]
class PowerClean(Oly):
    deep=False
    def keys(s): return [(0,s.FL)]+s.pull(.07,.31)+s.rack(.31,s.deep)+[(.47 if s.deep else .46,dict(RACKED,**(dict(y=.17,h=.55,ln=19) if s.deep else dict(y=.06,h=.84,ln=7)))),(.58,dict(RACKED,**UPR))]+s.unrack(.66,s.down(.89,.97))
class FullClean(PowerClean): deep=True
class LowHangClean(PowerClean):
    prim=['quads']; sec=['glutes','hamstrings','lower_back','neck_traps','calves','front_delts']; deep=True
    def keys(s): return [(0,s.KN),(.07,s.KN)]+s.pull(-.04,.27)[2:]+s.rack(.27,True)+[(.44,dict(RACKED,y=.17,h=.55,ln=19)),(.56,dict(RACKED,**UPR))]+s.unrack(.66,[(.92,s.KN),(1,s.KN)])
class CleanPull(Oly):
    prim=['quads']; sec=['hamstrings','glutes','lower_back','neck_traps','forearms']; hot=(.10,.46)
    def keys(s): return [(0,s.FL)]+s.pull(.08,.38)+[(.45,dict(y=0,h=.99,ln=-1,p=26,by=-.17,bz=-.84,up=9,ex=1,ey=.1,ez=.3,ha=0)),(.56,dict(DOWN,**STAND)),(.64,dict(DOWN,**STAND)),(.76,dict(DOWN,y=.13,h=.90,ln=36,p=0,by=0)),(.85,s.KN),(.95,s.FL),(1,s.FL)]
class SnatchHigh(CleanPull): wide=True; prim=['hamstrings']; sec=['glutes','quads','lower_back','neck_traps','calves']; cam=CAM(48,8,.94,5.9,-.05)
class CleanShrug(Oly):
    """from the thighs, a quick push of the legs and a high shrug"""
    prim=['neck_traps']; sec=['forearms','front_delts','calves']; cam=CAM(130,8,.98,5.3,-.0); hot=(.18,.55)
    def keys(s): a=dict(DOWN,y=.07,h=.94,ln=17,p=0,by=-.07); return [(0,a),(.10,a),(.36,dict(y=-.01,h=1.0,ln=-2,p=24,by=-.15,bz=-.955,up=9.5,ex=1,ey=.4,ez=.0)),(.48,dict(y=-.01,h=1.0,ln=-2,p=24,by=-.15,bz=-.955,up=9.5,ex=1,ey=.4,ez=.0)),(.72,a),(1,a)]
class SnatchShrug(CleanShrug): wide=True
class PowerSnatch(Oly):
    wide=True; deep=False; sec=['glutes','quads','lower_back','neck_traps','front_delts','side_delts','calves']; cam=CAM(44,8,1.10,6.5,-.03)
    def catch(s): return dict(OVER,**(dict(y=.06,h=.84,ln=9,p=0,by=.05) if not s.deep else dict(y=.17,h=.53,ln=25,p=0,by=.10)))
    def keys(s): return [(0,s.FL)]+s.pull(.06,.30)+s.up(.30,s.deep)+[(.49,s.catch()),(.60,dict(OVER,**UPR))]+s.drop(.67,s.down(.90,.97))
class FullSnatch(PowerSnatch): deep=True; prim=['quads']; sec=['hamstrings','glutes','lower_back','neck_traps','front_delts','side_delts']
class HangSnatch(PowerSnatch):
    deep=True
    def keys(s): a=dict(DOWN,y=.13,h=.90,ln=36,p=0,by=0); return [(0,dict(DOWN,**STAND)),(.05,dict(DOWN,**STAND)),(.17,a),(.27,dict(y=-.02,h=1.0,ln=-4,p=36,by=-.15,bz=-.93,ex=1,ey=.1,ez=.2,up=7.5))]+s.up(.27,True)+[(.47,s.catch()),(.60,dict(OVER,**UPR))]+s.drop(.70,[(.96,dict(DOWN,**STAND)),(1,dict(DOWN,**STAND))])
class MuscleSnatch(PowerSnatch):
    """the legs stay straight after the pull, the arms turn the bar over"""
    def keys(s): return [(0,s.FL)]+s.pull(.06,.32)+[(.38,dict(y=0,h=.985,ln=0,p=0,by=-.20,bz=-.30,ha=-6,ex=1,ey=0,ez=.5,ov=0)),(.44,dict(by=-.17,bz=-.02,ha=-95,ex=1,ey=-.4,ez=0,ov=.12)),(.49,dict(by=-.10,ha=-155,ov=.65)),(.54,dict(OVER,**UPR)),(.62,dict(OVER,**UPR))]+s.drop(.67,s.down(.90,.97))
class PushPress(Oly):
    """a short dip, the legs start the bar and the arms finish"""
    prim=['front_delts','side_delts']; sec=['quads','triceps','glutes','calves']; cam=CAM(42,7,1.10,5.7,-.0); hot=(.12,.55); jerk=False
    def keys(s):
        dip=dict(y=.03,h=.91,ln=1,p=0); a=[(0,dict(RACKED,**UPR)),(.07,UPR),(.17,dict(dip)),(.245,dict(y=0,h=1.0,ln=0,p=26))]+s.press(.21,.15)
        if s.jerk: a+=[(.315,dict(y=.03,h=.93,ln=2,p=8)),(.355,dict(y=.06,h=.85,ln=6,p=0)),(.42,dict(y=.06,h=.85,ln=6,p=0)),(.42,dict(ov=1)),(.54,UPR)]
        else: a+=[(.36,UPR)]
        return a+s.unpress(.63,.15)+[(.63,UPR),(.79,dict(y=.02,h=.95,ln=1)),(.88,UPR),(1,dict(RACKED,**UPR))]
    def setup(s,F):
        k0=s.keys
        def merged():
            m={}
            for u,d in k0(): m.setdefault(round(u,4),{}).update(d)
            return sorted(m.items())
        s.keys=merged; Oly.setup(s,F)
class PowerJerk(PushPress): jerk=True; prim=['quads']; sec=['front_delts','side_delts','triceps','glutes','calves','abs']
class PushPressBack(PushPress):
    """the bar starts on the traps"""
    dx=.21; plate=.20
    NB=dict(by=.10,bz=.052,ha=-160,ex=.7,ey=.15,ez=-1,ov=0,rk=0,up=3)
    def press(s,u,d): return [(u,s.NB),(u+.45*d,dict(by=.085,ov=.45,ha=-172,ex=.8,ey=.1,ez=-1)),(u+d,dict(OVER,ey=.1,ez=-1))]
    def unpress(s,u,d): return [(u,dict(OVER,ey=.1,ez=-1)),(u+.55*d,dict(by=.085,ov=.45,ha=-172,ex=.8,ey=.1,ez=-1)),(u+d,s.NB)]
    def keys(s): return [(u,{**d,**s.NB}) if u in(0,1) else (u,d) for u,d in PushPress.keys(s)]
class CleanPress(PushPress):
    """from the floor to the shoulders and on overhead"""
    n=108; sec=['quads','glutes','hamstrings','lower_back','neck_traps','triceps']; cam=CAM(50,8,1.08,6.4,-.04); hot=(.10,.62)
    def keys(s): c=.7; f=lambda L:[(u*c,d) for u,d in L]; return f([(0,s.FL)]+s.pull(.06,.30)+s.rack(.30,False)+[(.50,dict(RACKED,y=.06,h=.84,ln=7)),(.60,dict(RACKED,**UPR))])+[(.44,UPR)]+s.press(.45,.13)+[(.63,dict(OVER,**UPR))]+s.unpress(.64,.10)+[(.75,dict(RACKED,**UPR))]+[(.75+(u-.66)*.72,d) for u,d in s.unrack(.66,s.down(.90,.98))[1:-1]]+[(1,s.FL)]
# ================================================= dumbbells
class WristOne(Solo,DBWrist):
    """one arm at a time; the other hand on its thigh"""
    cam=CAM(50,11,.58,3.7,-.25)
    def rest(s,F,p): return onthigh(F,dict(p,clav=(0,4)))
class WristOneDown(WristOne): up=False; a0,a1=-44,38
class Cuban(Arms):
    """up to the shoulders, the forearms turn up, then overhead"""
    prim=['side_delts','rear_delts']; sec=['neck_traps','front_delts']; cam=CAM(26,6,1.06,4.9)
    def pose(s,F,t):
        p=s.body(F); a,b,c=[ease01(clamp((t-x)/y)) for x,y in((0,.38),(.34,.34),(.66,.34))]; p['clav']=(lerp(0,12,c),0); u=vslerp(vslerp(nrm(.12,-.08,-1),nrm(1,-.16,-.02),a),nrm(.12,-.03,1),c); w=math.pi*b; f=V((.02,-math.sin(w)-.03,-math.cos(w))).normalized(); f=vslerp(f,nrm(-.05,0,1),c); fk(F,p,u,f,X); return s.done(F,p)
class OneBellRaise(Two):
    """feet wide, both hands around the heads of one dumbbell, straight arms up in front"""
    prim=['front_delts','side_delts']; sec=['neck_traps','forearms']; cam=CAM(38,7,1.0,4.9); lift='first'
    def scene(s,F): s.db=gear.dumbbell()
    def pose(s,F,t):
        p=stand(F,x=.24,toe=22); p['clav']=(lerp(0,8,t),lerp(2,7,t)); S=shoulder(F,p); a=lerp(9,128,t); d=sag(a); L=F.arm*.965; w=.142; c=V((0,S.y,S.z))+d*(math.sqrt(L*L-(S.x-w)**2)+.075); s.c=c; p.update(wrist=c-d*.078+X*w,hd=nrm(-.10,d.y,d.z),hl=rot(X,-a)@Y,elbow=V((1,.2,0)),curl=(22,34,22),thumb=REST['thumb']); return s.both(F,p,other(p,wrist=p['wrist'].copy()))
    def gearpose(s,F,t): gear.along(s.db,s.c,X)
class HeadBench(DBRow):
    """bent over, the forehead rests on a high bench"""
    prim=['rear_delts']; sec=['mid_back']; lean=76; cam=CAM(62,12,.82,4.9,.0); lift='first'; K=158
    def scene(s,F):
        measure(F); p=s.body(F); F.solve(dict(p,wrist=V((.3,0,.8)),hd=-Z,hl=X,elbow=Y)); H=F.D['head']@F.h('head'); z=H.z-.105; y=H.y-.05; gear.box((0,y-.17,z-.035),(.30,.50,.07),PD(),None,.022); [gear.box((k*.10,y-.24,(z-.07)/2),(.05,.05,z-.07),FR()) for k in(1,-1)]; gear.box((0,y-.24,.03),(.60,.08,.06),FR()); gear.box((0,y-.24,.03),(.08,.56,.06),FR())
    def body(s,F): p=BentRow.body(s,F); p['headR']=rot(X,s.lean+6); return p
    def pose(s,F,t):
        p=s.body(F); p['clav']=(0,lerp(6,-3,t)); a=math.radians(lerp(5,82,t)); b=a-math.radians(12); fk(F,p,V((math.sin(a),-.10,-math.cos(a))),V((math.sin(b),-.16,-math.cos(b))),Y); return s.done(F,p)
class PronSkull(DBBench):
    """palms towards the feet; only the forearms move"""
    prim=['triceps']; sec=[]; cam=CAM(62,14,.64,4.4,.10)
    def pose(s,F,t): p=s.body(F); p['clav']=(3,0); b=math.radians(lerp(-2,112,t)); fk(F,p,nrm(.08,lerp(.04,.02,t),1),V((-.04,math.sin(b),math.cos(b))),X,-4); return s.done(F,p)
class BackShrug(SpiderCurl):
    """straight arms; only the shoulder blades come together"""
    prim=['mid_back']; sec=['neck_traps']; cam=CAM(138,20,.86,4.5,-.08); tilt=56
    def pose(s,F,t): p=s.body(F); p['clav']=(0,lerp(12,-13,t)); fk(F,p,nrm(.07,-.03,-1),nrm(.02,-.05,-1),Y); return s.done(F,p)
class LyingRear(Prone):
    """face down on a flat bench, the arms open to the sides"""
    prim=['rear_delts']; sec=['mid_back']; pz=.80; cam=CAM(44,20,.80,4.9,.10)
    def pose(s,F,t): p=s.body(F); p['clav']=(0,lerp(8,-5,t)); a=math.radians(lerp(5,84,t)); b=a-math.radians(12); fk(F,p,V((math.sin(a),-.06,-math.cos(a))),V((math.sin(b),-.10,-math.cos(b))),Y); return s.done(F,p)
class LyingRearOne(Solo,LyingRear):
    def scene(s,F): measure(F); Prone.scene(s,F)
    def rest(s,F,p): p.pop('grip',None); fk(F,p,nrm(.10,-.06,-1),nrm(-.02,-.12,-1),Y); p.update(REST,clav=(0,8)); return p
# ================================================= cables
class CableWrist(Cable):
    prim=['forearms']; sec=[]; cam=CAM(58,11,.60,4.6,-.50); up=True; a0,a1=-46,42; pose=WristCurl.pose; bw=.24
    def station(s,F): WristCurl.scene(s,F); return tower(-1.45,.16,top=1.7)
class HighRow(CableRow):
    """sitting on a platform, so the pull goes down to the waist"""
    prim=['lats']; sec=['mid_back','neck_traps','biceps']
    def station(s,F): T=CableRow.station(s,F); gear.box((0,.0,s.sz+.055),(.36,.40,.11),gear.mat('Wood',(.50,.33,.17),.6),None,.008); s.sz+=.11; return T
class NeckRow(CableRow):
    """low rope to the neck, elbows high"""
    att='rope'; prim=['rear_delts','side_delts']; sec=['mid_back','biceps','neck_traps']; cam=CAM(124,16,.66,5.0,-.42)
    def pose(s,F,t):
        ln=lerp(8,-6,t); p=dict(pelvis=V((0,0,s.sz+.095)),pelvisR=rot(X,ln*.6),chestR=rot(X,ln),headR=rot(X,ln*.3),ankle=V((.17,s.fy,s.sz-.09)),footR=rot(X,-76)@rot(Z,4),knee=V((.12,-.1,1)),clav=(lerp(0,5,t),lerp(12,-9,t))); fk(F,p,vslerp(nrm(-.02,-1,-.34),nrm(1,.05,.10),t),vslerp(nrm(-.08,-1,-.26),nrm(-.75,-.75,.12),t),vslerp(nrm(0,-.1,-1),nrm(-.35,.25,-.9),t)); return s.done(F,p)
class RopeStandCrunch(Cable):
    """back to the stack, the rope over the shoulders"""
    att='rope'; prim=['abs']; sec=['obliques']; cam=CAM(60,8,1.02,5.4,.18)
    def station(s,F): return tower(.95,2.09,side=-1,arm=.36)
    def pose(s,F,t):
        ln=lerp(3,52,t); p=bent(F,164,ln,lambda F,p:p['pelvis'].y*.75+shoulder(F,p).y*.25-.02,x=.14,tilt=.30); p.update(headR=rot(X,ln*1.08),clav=(4,6)); R=p['chestR']; fk(F,p,R@nrm(.22,-.62,-.72),R@nrm(-.16,.10,1),R@nrm(.55,.50,-.0)); s.check={}; return s.done(F,p)
    def gearpose(s,F,t):
        P=s.T['pul']; g=s.g; top=g+s.d*.03; low=g-s.d*.07; m=F.chest@V((0,F.back+.10,F.sh.z+.16)); J=m+(P-m).normalized()*.10
        for i,k in((0,1),(1,-1)): f=lambda q:V((k*q.x,q.y,q.z)); gear.stretch(s.ro[i],J,f(low)); gear.stretch(s.kn[i],f(low),f(low-(J-low).normalized()*.03))
        u=(P-J).normalized(); gear.stretch(s.link,J,J+u*.05); haul(s.T,J+u*.05)
class CableRevCrunch(ReverseCrunch):
    prim=['abs']; sec=['obliques']; cam=CAM(62,12,.40,5.6,-.42)
    def scene(s,F): gear.mat_floor(); measure(F); s.T=tower(-1.75,.20,top=1.5); s.st=gear.rod(.016,RB()); s.ro=[gear.rod(.006,RB()) for _ in(0,1)]; s.cf=[gear.rod(.046,RB(),40) for _ in(0,1)]
    def gearpose(s,F,t):
        A=F.wrp*0+s.A; d=(F.kneep-A).normalized(); c=A+d*.05; J=V((0,c.y,c.z)); u=(s.T['pul']-J).normalized(); J=J+u*.20
        for i,k in((0,1),(1,-1)): f=lambda q:V((k*q.x,q.y,q.z)); gear.stretch(s.cf[i],f(c-d*.018),f(c+d*.018)); gear.stretch(s.ro[i],f(c),J)
        gear.stretch(s.st,J-X*.03,J+X*.03); haul(s.T,J)
    def done(s,F,p): s.A=p['ankle'].copy(); return Bare.done(s,F,p)
class CableHipIn(BandHipIn):
    """the leg crosses in front of the other one against a low cable"""
    cam=CAM(12,7,.84,5.2,0,.30)
    def scene(s,F): F.only=1; s.T=tower(-.06,.16,x=1.20,side=-1,arm=.12,top=1.9); s.st=gear.rod(.050,RB(),48)
    def gearpose(s,F,t): c=s.A+s.d*.045; gear.stretch(s.st,c-s.d*.02,c+s.d*.02); haul(s.T,c+(s.T['pul']-c).normalized()*.048)
class IncTriCable(Cable,InclinePress):
    """on an incline bench, back to a high pulley; only the forearms move"""
    prim=['triceps']; sec=[]; lift='first'; cam=CAM(60,12,.98,5.8,.42); bw=.24; gx=.0
    def station(s,F): Press.scene(s,F); return tower(1.42,2.05,side=-1,arm=.30)
    def pose(s,F,t):
        p=s.body(F); p['clav']=(6,0); S=shoulder(F,p); u=nrm(.08,.10,1); e=S+u*F.ua; b=math.radians(lerp(96,2,t)); R=F.fa*.985+F.handlen*.84; bar(F,p,V((F.sh.x-.03,e.y+math.sin(b)*R,e.z+math.cos(b)*R)),X,u,-4,V((0,math.sin(b),math.cos(b)))); return s.done(F,p)
class IncPushCable(IncTriCable):
    """straight arms come from overhead down to the thighs"""
    prim=['lats']; sec=['triceps','rear_delts']; cam=CAM(60,12,.92,5.8,.42); bw=.27
    def pose(s,F,t): p=s.body(F); p['clav']=(lerp(9,0,t),0); a=lerp(166,32,t); fk(F,p,sag(a,.10),sag(a-7,.02),X); return s.done(F,p)
class SeatCableRear(Cable,SeatedRear):
    """sitting bent over, each hand holds the cable of the other side"""
    att='d'; prim=['rear_delts']; sec=['mid_back','side_delts','neck_traps']; cam=CAM(34,18,.72,6.4,-.18)
    def station(s,F): SeatedRear.scene(s,F); y=-F.thigh*.90-.16; return [tower(y,.18,x=-k*1.15,side=-1,arm=.16,top=1.75) for k in(1,-1)]
class HighPulleyCurl(Cable,Press):
    """on the back under a high pulley, the bar comes to the forehead"""
    prim=['biceps']; sec=['forearms']; lift='first'; cam=CAM(62,12,.92,5.9,.30); bw=.20
    def station(s,F): Press.scene(s,F); return tower(1.30,2.09,side=-1,arm=.52)
    def pose(s,F,t):
        p=s.body(F); p['clav']=(3,0); S=shoulder(F,p); u=nrm(.03,.06,1); e=S+u*F.ua; b=math.radians(lerp(20,128,t)); R=F.fa*.985+F.handlen*.84; bar(F,p,V((.10,e.y+math.sin(b)*R,e.z+math.cos(b)*R)),-X,V((.25,-1,.2)),0,V((0,math.sin(b),math.cos(b)))); return s.done(F,p)
# ================================================= body weight
def tip(p,M,o):
    """turns and moves a whole pose"""
    q=dict(p); [q.__setitem__(k,M@q[k]+o) for k in('pelvis','ankle','wrist','grip') if k in q]; [q.__setitem__(k,M@q[k]) for k in('pelvisR','chestR','headR','footR','toeR','hd','hl','elbow','knee') if k in q]; return q
class DecRevCrunch(ReverseCrunch):
    """on a sloping bench, head high, the hands hold its end"""
    floor=0; cam=CAM(66,10,.72,5.0,.10); al=24
    def scene(s,F):
        measure(F); s.M=rot(X,s.al); s.o=V((0,0,.46)); W=lambda q:s.M@V(q)+s.o; gear.box(W((0,.30,-.035)),(.29,1.16,.07),PD(),None,.022,s.M); fr=FR(); s.hb=gear.cyl(W((-.22,.05+F.sh.z-F.hip.z+.30,.045)),W((.22,.05+F.sh.z-F.hip.z+.30,.045)),.018,ST()); e=W((0,.05+F.sh.z-F.hip.z+.30,.045)); gear.stretch(gear.rod(.016,fr),e,W((0,.80,-.05)))
        for y in(-.16,.72): c=W((0,y,-.07)); gear.box((0,c.y,c.z/2),(.07,.07,c.z),fr); gear.box((0,c.y,.03),(.60,.08,.06),fr)
        a,b=W((0,-.16,0)).y,W((0,.72,0)).y; gear.box((0,(a+b)/2,.05),(.06,b-a,.05),fr)
    def done(s,F,p):
        S=shoulder(F,dict(p)); g=V((.125,.05+F.sh.z-F.hip.z+.30,.045)); p.pop('wrist'); p.update(grip=g,hl=X,hd=nrm(0,.4,-1),elbow=V((.55,.3,1)),curl=FLAT,r=.018)
        for _ in range(6): F.solve(p); v=(F.wrp-F.elp).normalized(); p['hd']=(p['hd']+V((0,v.y,v.z)).normalized()).normalized()
        return Bare.done(s,F,tip(p,s.M,s.o))
class FrogSit(Crunch):
    """soles together, knees out to the sides"""
    cam=CAM(44,24,.18,4.4,-.02); prim=['abs']; sec=['obliques']
    def pose(s,F,t):
        p=onfloor(F); y=p['pelvis'].y-.44*size(F); p.update(ankle=V((.068,y,.075)),footR=rot(Z,-8)@rot(Y,62),toeR=rot(Z,-8)@rot(Y,62),knee=V((1,-.25,.12))); p['chestR']=rot(X,-90+38*t); p['pelvisR']=rot(X,-90-4*t); p['headR']=rot(X,-84+46*t); p['clav']=(4,0); nape(F,p); return s.done(F,p)
class OneArmPush(Two):
    """feet wide, one hand under the chest, the other behind the back"""
    floor=-.012; prim=['chest']; sec=['triceps','front_delts','abs']; cam=CAM(50,14,.32,4.9,.02); lift='up'; only=1
    def scene(s,F): gear.mat_floor(); s.hand=None; F.only=1
    def at(s,F,z,x):
        lo,hi=-2,45; L=F.thigh+F.shin; dx=.27-F.hip.x
        for _ in range(22):
            b=(lo+hi)/2; p=prone(F,b,.84,66,x=.27); u=p['pelvisR']@Z; p['pelvis']-=u*(L-math.sqrt(L*L-dx*dx)); p.update(x); F.solve(p)
            if F.shp.z<z: lo=b
            else: hi=b
        return p
    def pose(s,F,t):
        L=F.ua+F.fa; top=.034+L*.965; bot=.22*F.sh.z; x=PushUp.arm(s,F); x['wrist']=V((F.sh.x-.065,-.5,.034)); x['elbow']=V((.55,.9,.2))
        if s.hand is None: s.at(F,lerp(top,bot,.6),x); s.hand=F.shp.y+.065
        x['wrist'].y=s.hand; p=s.at(F,lerp(top,bot,t),x); q=other(p); R=q['chestR']; q.update(wrist=F.chest@V((.075,F.back+.045,F.sh.z-.375)),hd=R@nrm(-1,.12,-.15),hl=R@nrm(-.15,0,1),elbow=R@V((1,.5,-.3)),curl=(22,28,18),thumb=REST['thumb']); return s.both(F,p,q)
class MixedChin(PullUp):
    """one palm forward, one palm back"""
    gx=.03; cam=CAM(140,4,1.38,6.3,.0); prim=['lats','mid_back']; sec=['biceps']; top=.12
    def done(s,F,p): D0=Bare.done(s,F,p); g=p['grip'].copy(); q=other(p,grip=g); bar(F,q,(g.x,g.y,g.z),-X,V((.2,-.35,-1)),0); D=F.solve2(p,q); s.check=dict(elbow_deg=ang(F.shp,F.elp,F.wrp),oarm=1000*F.other['armres']); return D
class GorillaChin(ChinUp):
    """a chin-up while the knees come to the chest"""
    prim=['abs']; sec=['lats','biceps']; cam=CAM(62,3,1.42,6.3,-.05)
    def legs(s,F,p,t): p['pelvisR']=rot(X,-30*t); h=p['pelvis']+p['pelvisR']@V((F.hip.x,0,0)); k=h+sag(lerp(18,122,t))*F.thigh*.998; p.update(ankle=k+sag(lerp(-62,4,t))*F.shin*.998,footR=rot(X,lerp(62,24,t)),knee=V((.02,-1,.6*t)))
class RingDip(Dips):
    cam=CAM(44,6,1.22,6.4,.0); prim=['triceps']; sec=['chest','front_delts']; bz=1.12
    def scene(s,F):
        measure(F); s.gx=F.sh.x+.095; T=2.45; fr=FR(); gear.box((0,-.02,T),(1.36,.08,.08),fr); [(gear.box((k*.66,-.02,T/2),(.08,.08,T),fr),gear.box((k*.66,-.02,.03),(.08,.80,.06),fr)) for k in(1,-1)]; m=gear.mat('Strap',(.70,.45,.05),.7); w=gear.mat('Wood',(.50,.33,.17),.6); r=.105
        for k in(1,-1):
            bpy.ops.mesh.primitive_torus_add(major_segments=64,minor_segments=16,major_radius=r,minor_radius=.0145,location=(k*s.gx,0,s.bz+r),rotation=(0,math.pi/2,0)); o=bpy.context.object; o.data.materials.append(w); [setattr(f,'use_smooth',True) for f in o.data.polygons]; gear.stretch(gear.rod(.010,m),(k*s.gx,0,s.bz+2*r),(k*s.gx,-.02,T))
class StrapPush(PushVar):
    """the hands hold two hanging handles above the floor"""
    hz=.24; dx=.06; cam=CAM(122,9,.74,6.2,-.05); prim=['chest']; sec=['triceps','front_delts','abs']
    def setup(s,F):
        gear.mat_floor(); measure(F); s.hand=None; s.han=grips(); m=gear.mat('Strap',(.70,.45,.05),.7); s.sr=[gear.rod(.011,m) for _ in(0,1)]; s.c2=[gear.rod(.006,m) for _ in range(4)]; T=s.T=1.95; fr=FR(); y=-.50; gear.box((0,y,T),(1.74,.08,.08),fr); [(gear.box((k*.85,y,T/2),(.08,.08,T),fr),gear.box((k*.85,y,.03),(.08,.80,.06),fr)) for k in(1,-1)]
    def arm(s,F): d=PushVar.arm(s,F); d.update(hd=nrm(-.02,-.30,-.95),hl=nrm(.75,.65,0),curl=FLAT,r=.015); d.pop('thumb'); d['wrist']=V((F.sh.x+s.dx,-.5,s.hz+.085)); return d
    def gearpose(s,F,t):
        g,d,l,n=hand(F,'L'); a,b=g-l*.06,g+l*.06; J=V((g.x+.02,g.y+(-.50-g.y)*.12,g.z+.20)); T=V((g.x+.03,-.50,s.T))
        for i,k in((0,1),(1,-1)): f=lambda q:V((k*q.x,q.y,q.z)); gear.stretch(s.han[i],f(a),f(b)); gear.stretch(s.c2[2*i],f(a),f(J)); gear.stretch(s.c2[2*i+1],f(b),f(J)); gear.stretch(s.sr[i],f(J),f(T))
class BallPush(DeclinePush):
    tz=.46; prim=['chest']; sec=['triceps','front_delts','abs']
    def box(s,z,y):
        r=z/2; bpy.ops.mesh.primitive_uv_sphere_add(segments=96,ring_count=64,radius=r,location=(0,y-.14,r)); o=bpy.context.object; o.data.materials.append(gear.mat('Ball',(.13,.27,.62),.38)); [setattr(f,'use_smooth',True) for f in o.data.polygons]
class HandPush(Bare):
    """upside down, heels on the wall"""
    prim=['front_delts','side_delts']; sec=['triceps']; cam=CAM(122,7,.92,5.6,.0); lift='up'; floor=0
    def scene(s,F): measure(F); s.wy=-.36; gear.box((0,s.wy-.03,1.10),(1.5,.05,2.20),gear.mat('Wall',(.62,.66,.72),.9))
    def pose(s,F,t):
        gx=F.sh.x+.10; L=reach(F)*.99; top=.034+math.sqrt((F.arm*.975)**2-(gx-F.sh.x)**2); bot=.335*F.sh.z/1.40; z=lerp(top,bot,t); y=lerp(.0,-.075,t); ay=s.wy+.115
        T=F.sh.z-F.hip.z; Lg=(F.thigh+F.shin)*.997; b=math.asin(clamp((y-ay)/(T+Lg))); R=rot(X,180+math.degrees(b)); p=dict(pelvis=V((0,0,1)),pelvisR=R,chestR=R,headR=R@rot(X,-14+10*t),clav=(lerp(14,4,t),0)); S=shoulder(F,dict(p,ankle=V((.1,0,1.8)),footR=R,knee=-Y)); p['pelvis']+=V((0,y-S.y,z-S.z)); h=p['pelvis']+R@V((F.hip.x,0,0)); A=h+R@(-Z)*Lg; A.x=.10; p.update(ankle=A,footR=R@rot(X,48),toeR=R@rot(X,48),knee=R@-Y)
        p.update(wrist=V((gx,.045,.034)),hd=nrm(.12,-1,0),hl=X,elbow=V((.8,.75,.0)),curl=(-12,-4,-2),thumb=PALM['thumb']); return s.done(F,p)
class PikePlank(Plank):
    """from the elbows; the hips go up and come down"""
    prim=['abs']; sec=['obliques','front_delts']; cam=CAM(64,10,.34,4.8,.02); lift='first'
    def setup(s,F): gear.mat_floor(); measure(F); s.e=None
    def pose(s,F,t):
        ez=.040; ex=dict(wrist=V((F.sh.x,-.8,ez)),hd=-Y,hl=-Z,elbow=V((0,1,-1)),r=.006,curl=(72,95,60),thumb=((.7,-.5,.45),(.75,.1,.6),(.6,.7,.3)))
        if s.e is None:
            for _ in range(3): p,b=level(F,ez+F.ua*.999,.80,66,ex); ex['wrist']=V((F.shp.x-.05,F.shp.y-F.fa*.985,ez))
            F.solve(p); s.e=(F.shp.y,ex['wrist'].copy(),p['ankle'].copy(),p['footR'],b)
        ey,W,A,fR,b0=s.e; a=math.radians(lerp(0,20,t)); S=V((0,ey+F.ua*math.sin(a),ez+F.ua*math.cos(a))); A0=V((0,A.y,A.z)); Lg=(F.thigh+F.shin)*.9985; T=F.sh.z-F.hip.z; v=A0-S; D=min(v.length,(Lg+T)*.9998); c=clamp((T*T+D*D-Lg*Lg)/(2*T*D)); th=math.acos(c); base=math.atan2(v.z,v.y); d=V((0,math.cos(base+th),math.sin(base+th))); H=S+d*T; R=rot(X,90+math.degrees(math.atan2(d.z,d.y))); l=(A0-H).normalized(); RP=rot(X,90+math.degrees(math.atan2(l.z,l.y))); mid=rot(X,lerp(math.degrees(math.atan2(d.z,d.y)),math.degrees(math.atan2(l.z,l.y)),.45)+90)
        p=dict(pelvis=H,pelvisR=mid,chestR=R,headR=R@rot(X,-10),ankle=A.copy(),footR=fR,toeR=Matrix.Identity(3),knee=RP@-Y,clav=(0,0)); p.update(ex,wrist=W); p['pelvis'].z+=.0; q=shoulder(F,p); p['pelvis']+=V((0,S.y-q.y,S.z-q.z)); return s.done(F,p)
    def done(s,F,p): return Bare.done(s,F,p)
class BodyUp(Plank):
    """from a plank on the forearms, the elbows straighten"""
    prim=['triceps']; sec=['abs','front_delts','forearms']; cam=CAM(60,11,.34,4.8,.0); lift='first'
    def setup(s,F): gear.mat_floor(); measure(F); s.w=None
    def pose(s,F,t):
        x=PushUp.arm(s,F); x['elbow']=V((.12,.7,-.6)); x['wrist']=V((F.sh.x+.02,-.8,.036)); z0=.045+F.ua*.995
        if s.w is None:
            for _ in range(3): level(F,z0,.80,66,x); x['wrist'].y=F.shp.y-F.fa*.98
            s.w=x['wrist'].copy()
        x['wrist']=s.w; L=F.arm*.955
        # the shoulders rise and come forward over the hands: the toes push the body along
        a,b=z0,z0+.45
        for _ in range(12):
            m=(a+b)/2; p,g=level(F,m,.80-.13*t,66,x); d=(F.shp-s.w).length
            if d<L: a=m
            else: b=m
        z1=a; p,g=level(F,lerp(z0,z1,t),.80-.13*t,66,x); return Bare.done(s,F,p)
class PlateCrunch(Crunch):
    """a plate held on the chest"""
    def scene(s,F): Crunch.scene(s,F); s.pl=plate(.13,.034)
    def pose(s,F,t):
        p=onfloor(F); p['chestR']=rot(X,-90+34*t); p['pelvisR']=rot(X,-90-4*t); p['headR']=rot(X,-84+42*t); p['clav']=(4,8); shoulder(F,p); R=p['chestR']; s.m=Matrix.Translation(F.chest@V((0,F.front-.034,F.sh.z-.17)))@R.to_4x4(); p.update(wrist=F.chest@V((.135,F.front-.075,F.sh.z-.225)),hd=R@nrm(-.85,-.02,.50),hl=R@nrm(-.50,0,-.86),elbow=R@V((1,-.1,-.7)),curl=(6,12,8),thumb=PALM['thumb']); return s.done(F,p)
    def move(s,F,t): s.pl.matrix_world=s.m
class Flutter(Two):
    """face down, the hips at the end of a bench, the legs go up and down in turn"""
    prim=['glutes']; sec=['hamstrings']; cam=CAM(66,10,.62,5.0,.12); lift='cycle'; reps=3; pz=.52; mid,sw=2,15
    def scene(s,F):
        z=s.pz; s.H=V((0,.06,z+(F.hip.y-F.front)*.97)); y0=s.H.y-(F.sh.z-F.hip.z)-.02; y1=s.H.y+.09; gear.box((0,(y0+y1)/2,z-.035),(.27,y1-y0,.07),PD(),None,.022); fr=FR(); [(gear.box((0,y,(z-.07)/2),(.07,.07,z-.07),fr),gear.box((0,y,.03),(.60,.08,.06),fr)) for y in(y0+.10,y1-.09)]; gear.box((0,(y0+y1)/2,.05),(.06,y1-y0-.2,.05),fr)
    def legs(s,F,p,a): a=math.radians(a); h=p['pelvis']+p['pelvisR']@V((F.hip.x,0,0)); d=V((.0,math.cos(a),math.sin(a))); f=rot(X,140-math.degrees(a)); p.update(ankle=h+d*(F.thigh+F.shin)*.993,footR=f,toeR=f,knee=V((0,math.sin(a),-math.cos(a)))); return p
    def body(s,F): 
        p=dict(pelvis=s.H,pelvisR=rot(X,90),chestR=rot(X,88),headR=rot(X,70),clav=(4,8)); S=shoulder(F,dict(p,ankle=V((.1,1,.5)),footR=rot(X,140),knee=-Z)); y0=s.H.y-(F.sh.z-F.hip.z)-.02; p.update(wrist=V((.092,y0+.10,S.z-F.arm*.78)),hd=nrm(-.42,0,-1),hl=Y,elbow=V((1,.1,0)),curl=(40,60,40),thumb=REST['thumb']); return p
    def pose(s,F,u): c=math.sin(2*math.pi*u*s.reps) if u<=1 else 0; p=s.body(F); q=other(p,wrist=p['wrist'].copy()); s.legs(F,p,s.mid+s.sw*c); s.legs(F,q,s.mid-s.sw*c); return s.both(F,p,q)
class RevHyper(Flutter):
    """both legs swing from hanging down to level with the body"""
    lift='first'; reps=1; pz=.98; prim=['hamstrings']; sec=['glutes','calves','lower_back']; cam=CAM(68,8,.80,5.4,.10)
    def pose(s,F,t): p=s.body(F); s.legs(F,p,lerp(-78,3,t)); p['pelvisR']=rot(X,lerp(82,90,t)); q=other(p,wrist=p['wrist'].copy()); return s.both(F,p,q)
class LeverShrug(Machine):
    """standing between two loaded levers"""
    prim=['neck_traps']; sec=['forearms']; cam=CAM(134,10,.92,5.0,.05)
    def scene(s,F): fr=FR(); s.P=V((.40,.95,.62)); [(gear.box((k*.40,.95,.32),(.07,.07,.64),fr)) for k in(1,-1)]; gear.box((0,.95,.03),(1.0,.08,.06),fr); gear.box((0,.95,.60),(.86,.06,.06),fr); s.lv=[gear.rod(.021,fr) for _ in(0,1)]; s.cr=[gear.rod(.018,fr) for _ in(0,1)]; s.han=grips(); s.pl=[gear.rod(.17,RB(),96) for _ in(0,1)]; s.pn=[gear.rod(.022,ST()) for _ in(0,1)]
    def pose(s,F,t): p=stand(F); p['clav']=(lerp(-3,9,t),0); S=shoulder(F,p); L=reach(F)*.985; g=V((F.sh.x+.085,S.y-.02,S.z-math.sqrt(L*L-.085**2))); bar(F,p,g,Y,V((.7,.5,0)),0,-Z); return s.done(F,p)
    def gearpose(s,F,t):
        g=s.g; e=V((.40,g.y+.10,g.z)); P=s.P; m=P.lerp(e,.55)
        for i,k in((0,1),(1,-1)): f=lambda q:V((k*q.x,q.y,q.z)); gear.stretch(s.lv[i],f(P),f(e)); gear.stretch(s.cr[i],f(e),f(g+Y*.075)); gear.stretch(s.han[i],f(g-Y*.065),f(g+Y*.078)); gear.stretch(s.pl[i],f(m+X*.03),f(m+X*.085)); gear.stretch(s.pn[i],f(m),f(m+X*.12))
class PadShrug(StandCalf):
    """under the shoulder pads of a calf machine; the shoulders lift them"""
    prim=['neck_traps']; block=0; cam=CAM(122,14,1.0,5.0,.1)
    def scene(s,F):
        fr=FR(); gear.box((0,.62,.95),(.10,.10,1.9),fr); gear.box((0,.36,.03),(.10,.62,.06),fr); gear.box((0,.62,.03),(.70,.08,.06),fr); s.pd=[gear.box((0,0,0),(.12,.19,.06),PD(),None,.024) for _ in(0,1)]; s.lv=[gear.rod(.022,fr) for _ in(0,1)]
    def pose(s,F,t): p=stand(F); p['clav']=(lerp(-3,10,t),0); idle(F,p,.12,.02); D=s.done(F,p); s.sz2=F.shp.z; return D
    def gearpose(s,F,t):
        z=s.sz2+.066*size(F)**2
        for i,k in((0,1),(1,-1)): c=V((k*.150*size(F),F.shp.y+.035,z)); s.pd[i].location=c; gear.stretch(s.lv[i],c+V((0,.06,.02)),V((k*.05,.62,1.50)))
class BallBridge(Bare):
    """the upper back on a ball, the hips go up"""
    prim=['glutes']; sec=['hamstrings','lower_back']; cam=CAM(64,9,.42,4.8,.04); lift='first'
    def scene(s,F): measure(F); s.r=.275*size(F); s.c=V((0,.42,s.r)); bpy.ops.mesh.primitive_uv_sphere_add(segments=96,ring_count=64,radius=s.r,location=s.c); o=bpy.context.object; o.data.materials.append(gear.mat('Ball',(.13,.27,.62),.38)); [setattr(f,'use_smooth',True) for f in o.data.polygons]
    def pose(s,F,t):
        a=lerp(-30,2,t); R=rot(X,-90-a); rest=V((0,F.back-.008,F.sh.z-.15)); C=s.c-(R@Y)*s.r; Pc=C-R@rest+R@F.hipc; k=(F.sh.z-.15-F.hip.z)+F.thigh*.97; p=dict(pelvis=Pc,pelvisR=R,chestR=R,headR=rot(X,lerp(-56,-76,t)),clav=(0,0),ankle=V((.15,s.c.y-k,F.ankle.z)),footR=rot(Z,8),knee=V((.12,-.4,1))); onhip(F,p); return s.done(F,p)
VAR9={'Power_Clean':PowerClean,'Clean':FullClean,'Hang_Clean_-_Below_the_Knees':LowHangClean,'Clean_Pull':CleanPull,'Snatch_Pull':SnatchHigh,'Clean_Shrug':CleanShrug,'Snatch_Shrug':SnatchShrug,'Power_Snatch':PowerSnatch,'Snatch':FullSnatch,'Hang_Snatch':HangSnatch,'Muscle_Snatch':MuscleSnatch,'Push_Press':PushPress,'Push_Press_-_Behind_the_Neck':PushPressBack,'Power_Jerk':PowerJerk,'Clean_and_Press':CleanPress,
'Seated_One-Arm_Dumbbell_Palms-Up_Wrist_Curl':WristOne,'Seated_One-Arm_Dumbbell_Palms-Down_Wrist_Curl':WristOneDown,'Cuban_Press':Cuban,'Single_Dumbbell_Raise':OneBellRaise,'Bent_Over_Dumbbell_Rear_Delt_Raise_With_Head_On_Bench':HeadBench,'Dumbbell_Tricep_Extension_-Pronated_Grip':PronSkull,'Middle_Back_Shrug':BackShrug,'Lying_Rear_Delt_Raise':LyingRear,'Dumbbell_Lying_One-Arm_Rear_Lateral_Raise':LyingRearOne,
'Cable_Wrist_Curl':CableWrist,'Elevated_Cable_Rows':HighRow,'Low_Pulley_Row_To_Neck':NeckRow,'Standing_Rope_Crunch':RopeStandCrunch,'Cable_Reverse_Crunch':CableRevCrunch,'Cable_Hip_Adduction':CableHipIn,'Cable_Incline_Triceps_Extension':IncTriCable,'Cable_Incline_Pushdown':IncPushCable,'Cable_Seated_Lateral_Raise':SeatCableRear,'Lying_Close-Grip_Bar_Curl_On_High_Pulley':HighPulleyCurl,
'Decline_Reverse_Crunch':DecRevCrunch,'Frog_Sit-Ups':FrogSit,'Single-Arm_Push-Up':OneArmPush,'Mixed_Grip_Chin':MixedChin,'Gorilla_Chin_Crunch':GorillaChin,'Ring_Dips':RingDip,'Suspended_Push-Up':StrapPush,'Push-Ups_With_Feet_On_An_Exercise_Ball':BallPush,'Handstand_Push-Ups':HandPush,'Butt-Ups':PikePlank,'Body-Up':BodyUp,'Weighted_Crunches':PlateCrunch,'Flutter_Kicks':Flutter,'Reverse_Hyperextension':RevHyper,'Leverage_Shrug':LeverShrug,'Calf-Machine_Shoulder_Shrug':PadShrug,'Physioball_Hip_Bridge':BallBridge}
VARIATIONS9={'fedb:'+k:v for k,v in VAR9.items()}
