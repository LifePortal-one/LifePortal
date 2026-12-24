"""Each exercise: setup(F) -> gear; pose(F,s) with s 0 start .. 1 end; muscles; camera."""
import math
from mathutils import Vector,Matrix
from pose import *
import gear
def lerp(a,b,t): return a+(b-a)*t
class Squat:
    name='Barbell Back Squat'; prim=['quads','glutes']; sec=['hamstrings','lower_back']
    cam=dict(az=48,el=7,target=(0,.0,.84),dist=4.5); lift='up'   # s goes down first, up is the effort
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
            p['grip']=Vector((.40,0,1.4)); p.update(curl=(60,85,45))
            F.solve(p); bar=F.chest@barrest; y+=mid-bar.y
        p['pelvis'].y=y; F.solve(p); bar=F.chest@barrest; p['grip']=Vector((F.sh.x+.21,bar.y,bar.z))
        fwd=Rc@Vector((0,-.1,1)); p['hd']=fwd; D=F.solve(p); s.barp=bar
        s.check=dict(bar_over_midfoot_mm=1000*(bar.y-mid),knee=ang(F.hipp,F.kneep,A),hip_minus_knee_cm=100*(F.hipp.z-F.kneep.z),knee_past_toe_cm=100*((F.ball.y-.06+0)-F.kneep.y),lean=lean)
        return D
    def gearpose(s,F,t): s.bar.location=s.barp
ALL={'squat':Squat}
