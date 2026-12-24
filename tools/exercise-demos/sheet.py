"""sheet.py sex out.png size ids... : one process, many exercises, start/middle/end from two angles, for looking the form over"""
import sys,os,time,traceback
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import bpy
S=os.environ.get('DEMO_WORK',os.getcwd()); sex,out,size=sys.argv[1],sys.argv[2],int(sys.argv[3])
import studio,pose,library
for i,ex in enumerate(sys.argv[4:]):
    try:
        bpy.ops.wm.open_mainfile(filepath=f'{S}/{sex}.blend'); E=library.ALL[ex](); F=pose.Figure(bpy.data.objects['Rig']); E.setup(F); pose.paint(F,E.prim,E.sec); G=pose.glow_nodes()
        studio.setup(size,6); bpy.context.scene.render.threads_mode='FIXED'; bpy.context.scene.render.threads=1; bpy.data.objects['Ground'].location=(0,0,getattr(E,'floor',0)); c=E.cam
        for j,(t,v) in enumerate(((0,None),(.5,None),(1,None),(0,90),(1,90))):
            F.apply(E.pose(F,t)); E.gearpose(F,t)
            if v is None: print(sex,ex,f't={t} arm={F.armres*1000:.0f}mm leg={F.legres*1000:.0f}mm twist={F.twist:.0f} wrist={F.wristbend:.0f}',' '.join(f'{k}={x:.0f}' for k,x in E.check.items()),flush=True)
            studio.camera(c['az'] if v is None else v,c['el'],c['target'],c['dist']); bpy.context.scene.render.filepath=f'{out}_{i:02d}_{j}.png'; bpy.ops.render.render(write_still=True)
    except Exception: print('FAILED',ex,traceback.format_exc()[-400:],flush=True)
