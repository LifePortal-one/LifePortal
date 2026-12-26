import bpy,bmesh,math,sys,random
from mathutils import Vector as V
names=sys.argv[1:]
def poly(n,r=1,rot=0,sx=1,sy=1): return [(math.cos(rot+2*math.pi*i/n)*r*sx,math.sin(rot+2*math.pi*i/n)*r*sy) for i in range(n)]
def scale(o,k,cy=0): return [(x*k,(y-cy)*k+cy) for x,y in o]
heater=[(-.86,.86),(0,.98),(.86,.86),(.86,.1),(.66,-.42),(.34,-.78),(0,-1.04),(-.34,-.78),(-.66,-.42),(-.86,.1)]
kite=[(0,1.0),(.52,.86),(.88,.5),(.82,-.02),(.5,-.56),(0,-1.08),(-.5,-.56),(-.82,-.02),(-.88,.5),(-.52,.86)]
octo=[(.48,1.02),(.82,.68),(.82,-.68),(.48,-1.02),(-.48,-1.02),(-.82,-.68),(-.82,.68),(-.48,1.02)]
drop=[(0,1.06),(.42,.74),(.8,.62),(.9,.1),(.62,-.5),(0,-1.08),(-.62,-.5),(-.9,.1),(-.8,.62),(-.42,.74)]
star=[(math.sin(math.pi*i/5)*(1 if i%2==0 else .45),math.cos(math.pi*i/5)*(1 if i%2==0 else .45)) for i in range(10)]
comp=[(math.sin(math.pi*i/4)*(1 if i%2==0 else .3),math.cos(math.pi*i/4)*(1 if i%2==0 else .3)) for i in range(8)]
bolt=[(.18,1),(-.55,-.12),(-.06,-.12),(-.22,-1),(.55,.2),(.06,.2)]
chev=[(-.8,-.35),(0,.45),(.8,-.35),(.8,-.0),(0,.8),(-.8,-.0)]
T=dict(
 Initiate=dict(o=poly(40),col=(.13,.14,.17),metal=1,rough=.36,glyph=chev,gs=.62,gy=-.12),
 Explorer=dict(o=poly(4,1.12,math.pi/2),col=(.72,.30,.12),metal=1,rough=.24,glyph=comp,gs=.56),
 Challenger=dict(o=heater,col=(.86,.89,.94),metal=1,rough=.2,glyph=bolt,gs=.52),
 Achiever=dict(o=poly(6,1.08,math.pi/2),col=(1,.62,.12),metal=1,rough=.2,glyph=star,gs=.52),
 Veteran=dict(o=octo,col=(.0,.27,.10),deep=(.0,.055,.025),hi=(.10,.80,.38),step=1,shards=[(90,.0)]*0+[(0,.34),(180,.34)]),
 Elite=dict(o=kite,col=(.006,.08,.62),deep=(.002,.012,.15),hi=(.18,.48,1),shards=[(12,.44),(168,.44),(-20,.34),(200,.34)]),
 Master=dict(o=drop,col=(.22,.015,.58),deep=(.05,.002,.15),hi=(.70,.30,1),shards=[(90,.40),(62,.40),(118,.40),(10,.42),(170,.42),(-22,.32),(202,.32)]),
 Legend=dict(o=poly(16,1.0,math.pi/16),col=(.36,.55,.76),deep=(.05,.12,.26),hi=(.93,.98,1),diamond=1,shards=[(90+i*30,(.46 if i%2==0 else .30)*(.55 if i==6 else 1)) for i in range(12)]))
def mat(name,col,metal,rough,emit=None,es=0,attr=False,coat=0):
    m=bpy.data.materials.new(name); m.use_nodes=True; b=m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value=(*col,1); b.inputs['Metallic'].default_value=metal; b.inputs['Roughness'].default_value=rough; b.inputs['Coat Weight'].default_value=coat; b.inputs['Coat Roughness'].default_value=.03
    if attr:
        a=m.node_tree.nodes.new('ShaderNodeVertexColor'); a.layer_name='c'; m.node_tree.links.new(a.outputs[0],b.inputs['Base Color']); m.node_tree.links.new(a.outputs[0],b.inputs['Emission Color']); b.inputs['Emission Strength'].default_value=es
    return m
def mesh(name,vs,fs,m,cols=None,bevel=0):
    me=bpy.data.meshes.new(name); me.from_pydata(vs,[],fs); me.materials.append(m); ob=bpy.data.objects.new(name,me); bpy.context.collection.objects.link(ob)
    if cols:
        L=me.color_attributes.new('c','FLOAT_COLOR','CORNER')
        for p,c in zip(me.polygons,cols):
            for l in p.loop_indices: L.data[l].color=(*c,1)
    bm=bmesh.new(); bm.from_mesh(me); 
    if not cols: bmesh.ops.recalc_face_normals(bm,faces=bm.faces)
    bm.to_mesh(me); bm.free()
    if bevel: b=ob.modifiers.new('b','BEVEL'); b.width=bevel; b.segments=3; b.limit_method='ANGLE'; b.angle_limit=.5
    return ob
def rings(rs,cap=True):
    "rs: list of (outline, z), the first at the back"
    n=len(rs[0][0]); vs=[(x,y,z) for o,z in rs for x,y in o]; fs=[]
    for k in range(len(rs)-1):
        for i in range(n): j=(i+1)%n; fs.append((k*n+i,k*n+j,(k+1)*n+j,(k+1)*n+i))
    if cap: fs.append(tuple((len(rs)-1)*n+i for i in range(n)))
    return vs,fs
def facecols(vs,fs,s,rnd):
    L=V((-.5,.75,.6)).normalized(); out=[]
    for f in fs:
        p=[V(vs[i]) for i in f]; n=(p[1]-p[0]).cross(p[2]-p[0]); n=n.normalized() if n.length else V((0,0,1)); n=n if n.z>0 else -n
        k=max(0,min(1,.40+.62*n.dot(L)-.12*n.z+rnd.uniform(-.34,.34))); d,c,h=V(s['deep']),V(s['col']),V(s['hi']); q=d.lerp(c,k*2) if k<.5 else c.lerp(h,(k-.5)*1.7)
        if s.get('diamond'): q=V([q[i]*(1+.32*math.sin(rnd.uniform(0,6.3)+i*2.1)) for i in range(3)])
        out.append(tuple(q))
    return out
def gem(s,o,z,k,rnd):
    n=len(o)
    if s.get('step'):
        vs,fs=rings([(scale(o,k),z),(scale(o,k*.80),z+.16),(scale(o,k*.60),z+.27),(scale(o,k*.42),z+.32),(scale(o,.02),z+.36)])
    else:
        a=scale(o,k); mid=[((a[i][0]+a[(i+1)%n][0])/2*.80,(a[i][1]+a[(i+1)%n][1])/2*.80) for i in range(n)]; t=scale(a,.52)
        vs=[(*p,z) for p in a]+[(*p,z+.17) for p in mid]+[(*p,z+.30) for p in t]; fs=[]
        for i in range(n):
            j=(i+1)%n; fs+=[(i,j,n+i),(j,n+j,n+i),(n+i,n+j,2*n+j),(n+i,2*n+j,2*n+i)]
        fs=[(f if True else f) for f in fs]; c=len(vs); vs.append((0,sum(p[1] for p in t)/n,z+.31))
        # the pavilion seen through the table: a small star of light and dark wedges
        fs+=[(2*n+i,2*n+(i+1)%n,c) for i in range(n)]
    return vs,fs
def shard(ang,L,r0,cy):
    a=math.radians(ang); d=V((math.cos(a),math.sin(a),0)); p=V((-d.y,d.x,0)); w=.15*(L/.42)**.5; b=d*r0+V((0,cy,0)); vs=[b-d*.35-p*w*.7,b-d*.35+p*w*.7,b+d*L*.45+p*w,b+d*L*.45-p*w,b+d*(L+.12),b-d*.35+V((0,0,.12)),b+d*L*.42+V((0,0,.17))]
    vs=[tuple(v+V((0,0,-.30))) for v in vs]; return vs,[(1,2,6,5),(0,5,6,3),(2,4,6),(3,6,4)]
def world():
    w=bpy.data.worlds.new('w'); bpy.context.scene.world=w; w.use_nodes=True; N,K=w.node_tree.nodes,w.node_tree.links; g=N.new('ShaderNodeTexCoord'); s=N.new('ShaderNodeSeparateXYZ'); m=N.new('ShaderNodeMath'); m.operation='MULTIPLY_ADD'; m.inputs[1].default_value=-.35; r=N.new('ShaderNodeValToRGB')
    K.new(g.outputs['Generated'],s.inputs[0]); K.new(s.outputs['X'],m.inputs[0]); K.new(s.outputs['Y'],m.inputs[2]); a=N.new('ShaderNodeMath'); a.operation='MULTIPLY_ADD'; a.inputs[1].default_value=.42; a.inputs[2].default_value=.5; K.new(m.outputs[0],a.inputs[0]); K.new(a.outputs[0],r.inputs[0]); e=r.color_ramp.elements; e[0].color=(.10,.11,.14,1); e[1].color=(1.0,1.0,1.0,1); e[1].position=1
    for p,c in((.30,.16),(.44,.55),(.52,.34),(.66,1.0),(.72,1.7),(.80,.9)): x=e.new(p); x.color=(c,c,c*1.03,1)
    K.new(r.outputs[0],N['Background'].inputs[0]); N['Background'].inputs[1].default_value=1.0
for name in names or T:
    bpy.ops.wm.read_factory_settings(use_empty=True); s=T[name]; o=s['o']; rnd=random.Random(7); world(); sc=bpy.context.scene
    if s.get('metal'):
        m=mat('m',s['col'],1,s['rough']); dk=mat('d',tuple(c*.62 for c in s['col']),1,s['rough']+.12); hi=mat('h',tuple(min(1,c*(2.6 if name=='Initiate' else 1.35)+.03) for c in s['col']),1,s['rough']*.8)
        vs,fs=rings([(o,-.2),(o,.02),(scale(o,.93),.13),(scale(o,.82),.13),(scale(o,.76),-.02),(scale(o,.03),.10)]); b=mesh('frame',vs,fs,m,bevel=.018); b.data.materials.append(dk); [p.__setattr__('material_index',1) for p in b.data.polygons[-len(o)-1:]]
        if len(o)>20: [p.__setattr__('use_smooth',False) for p in b.data.polygons]
        g=[(x*s['gs'],y*s['gs']+s.get('gy',0)) for x,y in s['glyph']]; n=len(g); cy=0 if s['glyph'] is not chev else -.02
        if s['glyph'] in(star,comp):
            vs=[(x,y,.09) for x,y in g]+[(0,0,.36)]; fs=[(i,(i+1)%n,n) for i in range(n)]; mesh('glyph',vs,fs,hi)
        else:
            vs,fs=rings([(g,-.01),(g,.20)]); mesh('glyph',vs,fs,hi,bevel=.03)
    else:
        fr=mat('fr',tuple(c*.75+.25*h for c,h in zip(s['col'],s['hi'])),1,.2); gm=mat('g',(1,1,1),.0,.06,es=.30 if not s.get('diamond') else .16,attr=True,coat=.12 if s.get('step') else .4)
        big=1.0
        vs,fs=rings([(o,-.25),(o,-.02),(scale(o,.95),.07),(scale(o,.87),.07),(scale(o,.84),-.02)],cap=False); mesh('bezel',vs,fs,fr,bevel=.012)
        vs,fs=gem(s,o,-.02,.85,rnd); mesh('gem',vs,fs,gm,facecols(vs,fs,s,rnd))
        for ang,L in s['shards']:
            a=math.radians(ang); d=(math.cos(a),math.sin(a)); r0=max((x*d[0]+y*d[1]) for x,y in o)*.93; vs,fs=shard(ang,L,r0,0); mesh('shard',vs,fs,gm,facecols(vs,fs,s,rnd))
    for loc,e,sz in(((-3,4,5),260,2.5),((4,1,4),90,2),((0,-4,3),40,3)):
        l=bpy.data.lights.new('l','AREA'); l.energy=e; l.size=sz; q=bpy.data.objects.new('l',l); q.location=loc; q.rotation_euler=(-V(loc)).to_track_quat('-Z','Y').to_euler(); bpy.context.collection.objects.link(q)
    c=bpy.data.cameras.new('c'); c.type='ORTHO'; c.ortho_scale=3.7; q=bpy.data.objects.new('c',c); q.location=(0,0,8); bpy.context.collection.objects.link(q); sc.camera=q
    r=sc.render; r.engine='CYCLES'; sc.cycles.samples=64; sc.cycles.use_denoising=True; r.resolution_x=r.resolution_y=680; r.film_transparent=True; sc.view_settings.view_transform='Standard'; r.filepath=f'raw/{name}.png'; bpy.ops.render.render(write_still=True)
