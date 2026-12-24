"""Each exercise: setup(F) -> gear; pose(F,s) with s 0 start .. 1 end; muscles; camera."""
import math
from mathutils import Vector,Matrix
from pose import *
import gear
def lerp(a,b,t): return a+(b-a)*t
class Squat:
    name='Barbell Back Squat'; prim=['quads','glutes']; sec=['hamstrings','lower_back']
    cam=dict(az=33,el=9,target=(0,.0,.84),dist=4.5); lift='up'   # s goes down first, up is the effort
    def setup(s,F): s.bar=gear.barbell()
    def pose(s,F,t):
        toe=20; stance=.185; k=F.thigh/.44
        A=Vector((stance,F.ankle.y,F.ankle.z)); fR=rot(Z,toe)
        mid=A.y-.055
        top=F.shin+F.thigh+A.z-.012; bot=F.shin*.90+A.z-.0+.01
        z=lerp(top,bot,t); lean=lerp(9,37,min(1,t*1.12)**.9 if t<.9 else 1)
        Rp=rot(X,lerp(7,33,t)); Rc=rot(X,lean); Rh=rot(X,lean*.45)
        # bar sits on the traps, in chest coordinates
        barrest=Vector((0,F.h('neck01').y+.088,F.sh.z+.052))
        y=0
        for _ in range(3):
            p=dict(pelvis=Vector((0,y,z)),pelvisR=Rp,chestR=Rc,headR=Rh,ankle=A,footR=fR,knee=rot(Z,toe+5)@-Y,
              clav=(6,-10),r=.014,elbow=Vector((.15,.45,-1)),hd=Vector((.0,-.25,1)),hl=X)
            p['grip']=Vector((.40,0,1.4)); p.update(curl=(68,92,55))
            F.solve(p); bar=F.chest@barrest; y+=mid-bar.y
        p['pelvis'].y=y; F.solve(p); bar=F.chest@barrest; p['grip']=Vector((F.sh.x+.21,bar.y,bar.z))
        fwd=(Rc@Vector((0,-.1,1))).normalized(); p['hd']=fwd; F.solve(p)
        for _ in range(4): p['hd']=(fwd*.35+(F.wrp-F.elp).normalized()*.65).normalized(); D=F.solve(p)
        s.barp=bar
        s.check=dict(bar_over_midfoot_mm=1000*(bar.y-mid),knee=ang(F.hipp,F.kneep,A),hip_minus_knee_cm=100*(F.hipp.z-F.kneep.z),knee_past_toe_cm=100*((F.ball.y-.06+0)-F.kneep.y),lean=lean)
        return D
    def gearpose(s,F,t): s.bar.location=s.barp
def stand(F,x=.11,toe=8,lean=0,y=0):
    A=Vector((x,F.ankle.y,F.ankle.z)); reach=(F.thigh+F.shin)*.9985; dx=F.hip.x-x
    Rp=rot(X,lean*.4)
    return dict(pelvis=Vector((0,F.ankle.y-.01+y,A.z+math.sqrt(reach**2-dx**2-.01**2))),pelvisR=Rp,chestR=rot(X,lean),headR=rot(X,lean*.6),ankle=A,footR=rot(Z,toe),knee=rot(Z,toe)@-Y)
def hang(F,p,out=.10,fwd=0.):
    """pins the elbow beside the body: returns elbow position"""
    q=dict(p,wrist=Vector((.3,0,.8)),hd=-Z,hl=X,elbow=Y); F.solve(q); d=Vector((out,-fwd,-1)).normalized(); return F.shp+d*F.ua
class Curl:
    name='Dumbbell Biceps Curl'; prim=['biceps']; sec=['forearms']; cam=dict(az=38,el=6,target=(0,-.04,.90),dist=4.1); lift='first'
    def setup(s,F): s.g=[gear.dumbbell(),gear.dumbbell()]
    def pose(s,F,t):
        p=stand(F); e=hang(F,p,.09); a=math.radians(lerp(12,138,t)); side=.10*math.cos(a)*0+.06
        d=Vector((side,-math.sin(a),-math.cos(a))).normalized()
        p.update(wrist=e+d*F.fa,hd=d,hl=-X,elbow=e-F.shp,r=.0145,curl=(68,92,55)); D=F.solve(p); s.ax=(D['wrist.L'].to_3x3()@F.hl); s.p=F.gripp-s.ax*.014
        s.check=dict(flex=180-ang(F.shp,F.elp,F.wrp),elbow_drift_mm=1000*(F.elp-e).length); return D
    def gearpose(s,F,t):
        M=Vector((-1,1,1)); gear.along(s.g[0],s.p,s.ax); gear.along(s.g[1],s.p*M,s.ax*M)
def prone(F,b,toey,footpitch,x=.10):
    """straight body from the toes, b = angle of the body line above the floor"""
    B=Vector((x,toey,F.ball.z)); fR=rot(X,footpitch); A=B+fR@(F.ankle-F.ball); u=Vector((0,-math.cos(math.radians(b)),math.sin(math.radians(b))))
    H=A+u*(F.thigh+F.shin)*.9985; R=rot(X,90-b)
    return dict(pelvis=Vector((0,H.y,H.z)),pelvisR=R,chestR=R,headR=rot(X,90-b-14),ankle=A,footR=fR,toeR=Matrix.Identity(3),knee=R@-Y)
def level(F,z,toey,fp,extra):
    lo,hi=-2,45
    for _ in range(22):
        b=(lo+hi)/2; p=prone(F,b,toey,fp); p.update(extra); F.solve(p)
        if F.shp.z<z: lo=b
        else: hi=b
    return p,b
class PushUp:
    name='Push-up'; prim=['chest','triceps']; sec=['front_delts','abs']; cam=dict(az=58,el=13,target=(0,.02,.30),dist=4.3); lift='up'; floor=-.012
    def setup(s,F): gear.mat_floor(); s.hand=None
    def arm(s,F): return dict(hd=Vector((.10,-1,0)),hl=X,elbow=Vector((.75,.75,.25)),curl=(-14,-6,-4),thumb=((.62,-.78,.05),(.72,-.68,.08),(.85,-.5,.05)),clav=(0,0),wrist=Vector((F.sh.x+.085,-.5,.034)))
    def pose(s,F,t):
        L=F.ua+F.fa; top=.034+L*.965; bot=.155*F.sh.z
        if s.hand is None:
            q,b=level(F,lerp(top,bot,.6),.84,66,s.arm(F)); s.hand=F.shp.y+.065
        x=s.arm(F); x['wrist'].y=s.hand; p,b=level(F,lerp(top,bot,t),.84,66,x); D=F.solve(p)
        v=F.elp-F.shp; s.check=dict(body_angle=b,elbow_deg=ang(F.shp,F.elp,F.wrp),shoulder_z_cm=100*F.shp.z,flare=math.degrees(math.atan2(v.x,v.y)),knee=ang(F.hipp,F.kneep,p['ankle'])); return D
    def gearpose(s,F,t): pass
class Plank:
    name='Plank'; prim=['abs','obliques']; sec=['front_delts','quads','glutes']; cam=dict(az=62,el=12,target=(0,.02,.26),dist=4.3); lift='hold'; floor=-.012
    def setup(s,F): gear.mat_floor()
    def pose(s,F,t):
        ez=.040; z=ez+F.ua*.999+.004*t; x=F.sh.x+.0
        ex=dict(wrist=Vector((x,-.8,ez)),hd=-Y,hl=-Z,elbow=Vector((.0,1,-1)),r=.006,curl=(72,95,60),thumb=((.7,-.5,.45),(.75,.1,.6),(.6,.7,.3)))
        for _ in range(3): p,b=level(F,z,.80,66,ex); ex['wrist']=Vector((F.shp.x-.05,F.shp.y-F.fa*.985,ez))
        D=F.solve(p); s.check=dict(body_angle=b,elbow_deg=ang(F.shp,F.elp,F.wrp),elbow_z_mm=1000*F.elp.z,elbow_under_shoulder_cm=100*(F.elp.y-F.shp.y),hip_line=ang(F.shp,F.hipp,p['ankle'])); return D
    def gearpose(s,F,t): pass
class Pushdown:
    name='Triceps Pushdown'; prim=['triceps']; sec=['forearms']; cam=dict(az=112,el=7,target=(0,-.26,1.02),dist=5.0); lift='first'
    def setup(s,F):
        fr,st,rb,ac=gear.FRAME(),gear.STEEL(),gear.RUB(),gear.ACC(); y=-.92
        for x in(.17,-.17): gear.box((x,y,1.08),(.06,.09,2.16),fr)
        gear.box((0,y,2.13),(.40,.09,.07),fr); gear.box((0,y,.03),(.56,.50,.06),fr); gear.box((0,y+.21,2.13),(.05,.50,.05),fr)
        for x in(.07,-.07): gear.cyl((x,y,.06),(x,y,2.1),.010,st)
        gear.box((0,y,.30),(.25,.10,.40),rb,None,.006); s.stack=gear.box((0,y,0),(.25,.10,.20),ac,None,.006)
        s.pul=Vector((0,y+.44,2.06)); gear.cyl(s.pul+Vector((-.014,0,0)),s.pul+Vector((.014,0,0)),.05,rb)
        s.cable=gear.rod(.0035,rb); s.c2=gear.rod(.0035,rb); s.bar=gear.empty('Bar'); gear.cyl((-.27,0,0),(.27,0,0),.0135,st,s.bar)
        for k in(1,-1): gear.cyl((k*.27,0,0),(k*.285,0,0),.018,rb,s.bar,.003)
        gear.cyl((0,0,0),(0,0,.07),.010,st,s.bar); s.y=y; s.L0=None; s.pose(F,0); s.gearpose(F,0)
    def pose(s,F,t):
        p=stand(F,lean=11,y=.035); e=hang(F,p,.03,.12); a=math.radians(lerp(98,10,t)); d=Vector((-.05,-math.sin(a),-math.cos(a))).normalized()
        n=Vector((0,math.cos(a),-math.sin(a)))
        p.update(wrist=e+d*F.fa,hd=(d-n*.12*(1-t)).normalized(),hl=X,elbow=e-F.shp,r=.0135,curl=(68,92,55)); D=F.solve(p); g=F.gripp; s.p=Vector((0,g.y,g.z))
        s.check=dict(elbow_deg=ang(F.shp,F.elp,F.wrp),elbow_drift_mm=1000*(F.elp-e).length,grip_x_cm=100*g.x); return D
    def gearpose(s,F,t):
        q=s.pul+Vector((0,.05,0)); v=(q-s.p).normalized(); s.bar.matrix_world=Matrix.Translation(s.p)@rot(X,-math.degrees(math.atan2(v.y,v.z))).to_4x4()
        gear.stretch(s.cable,s.p+v*.07,q); L=(q-s.p).length; s.L0=s.L0 or L; z=.602+L-s.L0
        s.stack.location=(0,s.y,z); gear.stretch(s.c2,(0,s.y,z+.1),(0,s.y,2.1))
class DipMachine:
    name='Dip Machine'; prim=['triceps','chest']; sec=['front_delts']; cam=dict(az=52,el=9,target=(0,.06,.72),dist=4.3); lift='first'
    def setup(s,F):
        fr,st,rb,ac,pad=gear.FRAME(),gear.STEEL(),gear.RUB(),gear.ACC(),gear.PAD(); s.seat=F.knee.z-.075; z=s.seat
        gear.box((0,-.05,z-.035),(.34,.40,.07),pad,None,.025); gear.box((0,-.02,(z-.07)/2),(.08,.10,z-.07),fr); gear.box((0,.10,.03),(.10,1.05,.06),fr); gear.box((0,.52,.03),(.80,.08,.06),fr); gear.box((0,-.27,.03),(.36,.08,.06),fr); [gear.cyl((x,.52,.9),(x,.52,1.32),.010,st) for x in(.07,-.07)]; gear.box((0,.52,1.33),(.24,.06,.03),fr)
        s.back=gear.box((0,0,0),(.30,.07,.56),pad,None,.028); gear.box((0,.36,.60),(.08,.07,1.14),fr)
        gear.box((0,.52,.55),(.26,.10,.84),rb,None,.006); s.stack=gear.box((0,.52,0),(.27,.11,.10),ac,None,.006)
        gear.cyl((-.36,.36,.72),(.36,.36,.72),.022,st)
        s.lev=[gear.rod(.02,fr) for _ in(0,1)]; s.han=[gear.rod(.016,rb) for _ in(0,1)]; s.conn=[gear.rod(.014,fr) for _ in(0,1)]; s.piv=Vector((.335,.36,.72))
    def pose(s,F,t):
        hz=s.seat+.095; A=Vector((.15,-.02-F.thigh*.98,F.ankle.z)); lean=lerp(3,6,t)
        p=dict(pelvis=Vector((0,-.02,hz)),pelvisR=rot(X,-4),chestR=rot(X,lean),headR=rot(X,lean*.4),ankle=A,footR=rot(Z,8),knee=Vector((.12,-1,1.2)),clav=(lerp(4,-4,t),0),
            hd=Vector((.36,0,-.93)),hl=Y,elbow=Vector((.35,1,0)),r=.016,curl=(66,88,50))
        q=dict(p,wrist=Vector((.3,0,.6))); F.solve(q); sh=F.shp; L=F.ua+F.fa
        y=sh.y+lerp(.035,.02,t)
        def height(want):      # handle height that gives this elbow angle, whatever the arm length
            a,b=sh.z-L-.12,sh.z-L*.45
            for _ in range(18):
                m=(a+b)/2; p['grip']=Vector((sh.x+.085,y,m)); F.solve(p)
                if ang(F.shp,F.elp,F.wrp)>want: a=m
                else: b=m
            return m
        z=lerp(height(84),height(166),t); p['grip']=Vector((sh.x+.085,y,z)); D=F.solve(p); s.g=p['grip']; s.bk=F.chest@Vector((0,F.h('spine02').y+.15,F.h('spine02').z)); s.lean=lean
        s.check=dict(elbow_deg=ang(F.shp,F.elp,F.wrp),knee=ang(F.hipp,F.kneep,A),handle_z=100*z,elbow_behind_cm=100*(F.elp.y-F.shp.y)); return D
    def gearpose(s,F,t):
        if not hasattr(s,'bk0'): s.bk0=s.bk.copy(); s.back.matrix_world=Matrix.Translation((0,s.bk0.y+(.0 if F.sh.z>1.36 else -.02),s.bk0.z))@rot(X,2).to_4x4()
        for k,i in((1,0),(-1,1)):
            g=Vector((k*s.g.x,s.g.y,s.g.z)); f=g+Vector((0,-.075,0)); r=g+Vector((0,.075,0)); gear.stretch(s.han[i],f,r); pv=Vector((k*s.piv.x,s.piv.y,s.piv.z)); gear.stretch(s.lev[i],r+Vector((0,-.01,0)),pv); gear.stretch(s.conn[i],pv,Vector((k*.03,s.piv.y,s.piv.z)))
        s.stack.location=(0,.52,1.022+.16*t)
ALL={'squat':Squat,'curl':Curl,'pushup':PushUp,'pushdown':Pushdown,'dip':DipMachine,'plank':Plank}
