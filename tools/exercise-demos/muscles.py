"""muscles.py sex out size [names] : one close-up per catalogue muscle, that muscle lit, on a transparent ground (the app's exercise tiles)"""
import sys,os
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import bpy
S=os.environ.get('DEMO_WORK',os.getcwd()); sex,out,size=sys.argv[1],sys.argv[2],int(sys.argv[3]); only=sys.argv[4:]
import studio,pose
from kit import *
from moves import foot,swingarm,other,TreadmillRun
def arms(F,p,a=2,el=12,out=.34): return swingarm(F,p,a,el,out)
def flex(F,p): fk(F,p,V((1,-.12,.10)),V((-.10,-.10,1)),-Y); p.update(curl=(62,88,50)); return p
def back(F,p): fk(F,p,V((.30,.45,-1)),V((.22,.62,-1)),Y); p.update(curl=(62,88,50)); return p
def front(F,p): fk(F,p,V((.18,-.10,-1)),V((.10,-1,.10)),Y); p.update(curl=(62,88,50)); return p
# lit; arms; camera round the body, height; what it looks at (F -> point); width of the picture in metres of a tall figure
s=lambda dz,x=0.,y=0.: lambda F:V((x,y,F.sh.z+dz*size_(F)))
h=lambda dz,x=0.,y=0.: lambda F:V((x,y,F.hip.z+dz*size_(F)))
size_=lambda F:(F.thigh+F.shin)/.862
TILES=dict(
 chest=(['chest'],arms,16,4,s(-.08),.56), shoulders=(['front_delts','side_delts','rear_delts'],arms,42,8,s(-.03,.05),.54), neck=(['neck'],arms,32,3,s(.10),.40),
 traps=(['traps','neck_traps'],arms,162,14,s(-.01),.54), lats=(['lats'],arms,160,6,s(-.21),.60), middle_back=(['mid_back'],arms,164,8,s(-.11),.54), lower_back=(['lower_back'],arms,160,6,h(.20),.54),
 abdominals=(['abs'],arms,16,4,h(.21),.50), biceps=(['biceps'],flex,8,4,lambda F:V((F.sh.x+.15,0,F.sh.z+.07)),.50), triceps=(['triceps'],back,112,6,lambda F:V((F.sh.x+.06,.07,F.sh.z-.17)),.50), forearms=(['forearms'],front,58,14,lambda F:V((F.sh.x+.04,-.20,F.sh.z-.24)),.48),
 glutes=(['glutes'],arms,150,4,h(-.02),.54), quadriceps=(['quads'],arms,22,4,h(-.22),.60), hamstrings=(['hamstrings'],arms,162,4,h(-.24),.60), adductors=(['adductors'],arms,20,3,h(-.27),.80), abductors=(['abductors'],front,60,4,h(-.04),.58), calves=(['calves'],arms,152,6,lambda F:V((0,0,F.shin*.62)),.54))
for n in only or [*TILES,'cardio']:
    bpy.ops.wm.open_mainfile(filepath=f'{S}/{sex}.blend'); F=pose.Figure(bpy.data.objects['Rig']); measure(F); studio.setup(size,48,False); r=bpy.context.scene.render; r.threads_mode='FIXED'; r.threads=2
    if n=='cardio':
        E=TreadmillRun(); E.k=size_(F); E.top=0; pose.paint(F,['quads'],['calves','glutes','hamstrings']); D=E.pose(F,.93); az,el,at,w=62,5,V((0,-.02,F.hip.z*.98)),1.84*size_(F)
    else:
        lit,hold,az,el,look,w=TILES[n]; pose.paint(F,lit,[]); wide=.24 if n=='adductors' else .13; p=stand(F,x=wide*size_(F),toe=14 if wide<.2 else 24); D=F.solve(hold(F,p)); at=look(F); w*=size_(F)
    F.apply(D); [g.outputs[0].__setattr__('default_value',1) for g in pose.glow_nodes()]
    studio.camera(az,el,at,w*70/36); r.filepath=f'{out}/{n}-{sex}.png'; bpy.ops.render.render(write_still=True); print('TILE',n,flush=True)
