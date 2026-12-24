"""render.py sex exercise mode  | mode: check (contact sheet, several angles) or frames a:b res spp"""
import bpy,sys,os,math,time,shutil
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
S=os.environ.get('DEMO_WORK',os.getcwd())   # .blend files in, frames out
sex,ex,mode=sys.argv[1:4]; slug=ex.replace(':','__')
bpy.ops.wm.open_mainfile(filepath=f'{S}/{sex}.blend')
import studio,pose,library
E=library.ALL[ex](); F=pose.Figure(bpy.data.objects['Rig']); E.setup(F); pose.paint(F,E.prim,E.sec); G=pose.glow_nodes()
c=E.cam
def at(t,glow):
    D=E.pose(F,t); F.apply(D); E.gearpose(F,t)
    for g in G: g.outputs[0].default_value=glow
def info(t):
    return f'{sex} {ex} t={t:.2f} arm_res={F.armres*1000:.1f}mm leg_res={F.legres*1000:.1f}mm elbow={pose.ang(F.shp,F.elp,F.wrp):.0f} twist={F.twist:.0f} wristbend={F.wristbend:.0f} '+' '.join(f'{k}={v:.1f}' for k,v in E.check.items())
sc=bpy.context.scene
ground=lambda: setattr(bpy.data.objects['Ground'],'location',(0,0,getattr(E,'floor',0)))
if mode=='check':
    studio.setup(420,10); ground(); views=sys.argv[4].split(',') if len(sys.argv)>4 else ['cam','90','0','180']; ts=[float(x) for x in (sys.argv[5] if len(sys.argv)>5 else '0,0.5,1').split(',')]
    zoom=[float(x) for x in sys.argv[6].split(',')] if len(sys.argv)>6 else None
    for i,t in enumerate(ts):
        at(t,1); print(info(t),flush=True)
        for j,v in enumerate(views):
            tg=c['target']; d=c['dist']
            if zoom: tg=zoom[:3]; d=zoom[3]
            studio.camera(c['az'] if v=='cam' else float(v),c['el'],tg,d); sc.render.filepath=f'{S}/chk/{sex}_{ex}_{i}_{j}.png'; bpy.ops.render.render(write_still=True)
else:
    a,b,n=[int(x) for x in sys.argv[4].split(':')]; res,spp=int(sys.argv[5]),int(sys.argv[6]); studio.setup(res,spp); ground(); studio.camera(**c)
    from timing import phase
    os.makedirs(f'{S}/out/{sex}_{slug}',exist_ok=True); sc.render.threads_mode='FIXED'; sc.render.threads=2
    seen={}
    for i in range(a,b):
        t,g=phase(i/n,E.lift); k=(round(t,4),round(g,3))
        if k in seen: shutil.copy(f'{S}/out/{sex}_{slug}/{seen[k]:03d}.png',f'{S}/out/{sex}_{slug}/{i:03d}.png'); continue
        seen[k]=i; at(t,g); sc.render.filepath=f'{S}/out/{sex}_{slug}/{i:03d}.png'; t0=time.time(); bpy.ops.render.render(write_still=True)
        print('frame',i,round(time.time()-t0,2),flush=True)
