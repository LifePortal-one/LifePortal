import bpy,math
from mathutils import Matrix,Vector
def mat(n,c,r=.4,m=0.):
    x=bpy.data.materials.get(n)
    if x: return x
    x=bpy.data.materials.new(n); x.use_nodes=True; b=x.node_tree.nodes['Principled BSDF']; b.inputs['Base Color'].default_value=(*c,1); b.inputs['Roughness'].default_value=r; b.inputs['Metallic'].default_value=m; return x
STEEL=lambda:mat('Steel',(.62,.64,.68),.28,1.); RUB=lambda:mat('Rubber',(.022,.024,.03),.55); ACC=lambda:mat('Accent',(.10,.22,.62),.45); PAD=lambda:mat('Pad',(.03,.035,.05),.6); FRAME=lambda:mat('Frame',(.20,.22,.26),.45,.3)
def cyl(a,b,r,m,parent=None,bev=0,v=48):
    a,b=Vector(a),Vector(b); bpy.ops.mesh.primitive_cylinder_add(vertices=v,radius=r,depth=(b-a).length); o=bpy.context.object
    o.matrix_world=Matrix.Translation((a+b)/2)@(b-a).to_track_quat('Z','Y').to_matrix().to_4x4(); o.data.materials.append(m); 
    for p in o.data.polygons: p.use_smooth=len(p.vertices)==4
    if bev: x=o.modifiers.new('b','BEVEL'); x.width=bev; x.segments=3; x.limit_method='ANGLE'
    if parent: o.parent=parent
    return o
_boxes=0
def box(c,s,m,parent=None,bev=.01,R=None):
    # boxes that overlap with a face in the same plane render black there: no two neighbours get quite the same size
    global _boxes; _boxes+=1; s=[v+.0007*(_boxes%8) for v in s]
    bpy.ops.mesh.primitive_cube_add(size=1); o=bpy.context.object; o.data.transform(Matrix.Diagonal((*s,1))); o.matrix_world=Matrix.Translation(c)@(R.to_4x4() if R else Matrix.Identity(4)); o.data.materials.append(m)
    x=o.modifiers.new('b','BEVEL'); x.width=bev; x.segments=3
    if parent: o.parent=parent
    return o
def empty(n): o=bpy.data.objects.new(n,None); bpy.context.collection.objects.link(o); return o
def barbell(plate=.225,half=.93):
    e=empty('Barbell'); cyl((-.66,0,0),(.66,0,0),.014,STEEL(),e)
    for s in(1,-1):
        cyl((s*.66,0,0),(s*half,0,0),.025,STEEL(),e); cyl((s*.655,0,0),(s*.675,0,0),.036,STEEL(),e,.003)
        cyl((s*.68,0,0),(s*.735,0,0),plate,RUB(),e,.012,96); cyl((s*.738,0,0),(s*.742,0,0),plate*.52,ACC(),e); cyl((s*.745,0,0),(s*.79,0,0),plate*.72,RUB(),e,.01,96); cyl((s*.80,0,0),(s*.825,0,0),.034,STEEL(),e,.003)
    return e
def rod(r,m,v=32):
    """unit cylinder on local Z, placed each frame with stretch()"""
    bpy.ops.mesh.primitive_cylinder_add(vertices=v,radius=r,depth=1); o=bpy.context.object; o.data.materials.append(m)
    for p in o.data.polygons: p.use_smooth=len(p.vertices)==4
    return o
def stretch(o,a,b):
    a,b=Vector(a),Vector(b); d=b-a; o.matrix_world=Matrix.Translation((a+b)/2)@d.to_track_quat('Z','Y').to_matrix().to_4x4()@Matrix.Diagonal((1,1,d.length,1))
def dumbbell():
    e=empty('Dumbbell'); cyl((-.065,0,0),(.065,0,0),.0145,STEEL(),e)
    for s in(1,-1):
        cyl((s*.060,0,0),(s*.066,0,0),.030,STEEL(),e,.002); cyl((s*.066,0,0),(s*.128,0,0),.056,RUB(),e,.010,64); cyl((s*.1285,0,0),(s*.1295,0,0),.034,ACC(),e)
    return e
def along(o,p,axis,up=Vector((0,0,1))):
    """put an object made along X at p, pointing along axis"""
    o.matrix_world=Matrix.Translation(p)@Vector(axis).to_track_quat('X','Z').to_matrix().to_4x4()
def mat_floor(): return box((0,0,-.006),(.72,2.05,.012),mat('Mat',(.10,.16,.30),.8),None,.004)

def shortbar(plate=.13):
    e=empty('ShortBar'); cyl((-.62,0,0),(.62,0,0),.014,STEEL(),e)
    for s in(1,-1):
        cyl((s*.445,0,0),(s*.46,0,0),.030,STEEL(),e,.002); cyl((s*.465,0,0),(s*.52,0,0),plate,RUB(),e,.010,96); cyl((s*.521,0,0),(s*.524,0,0),plate*.5,ACC(),e); cyl((s*.535,0,0),(s*.555,0,0),.026,STEEL(),e,.002)
    return e
EZS=.36   # slope of the angled grip
def ezbar(plate=.12):
    """cambered bar; local Z is the side facing the palm"""
    e=empty('EZ'); st=STEEL()
    for s in(1,-1):
        pts=[(0,0,0),(.045,0,0),(.085,0,-.018),(.185,0,.018),(.225,0,0),(.56,0,0)]
        for a,b in zip(pts,pts[1:]): cyl((s*a[0],0,a[2]),(s*b[0],0,b[2]),.0135,st,e)
        for a in pts[1:-1]:
            bpy.ops.mesh.primitive_uv_sphere_add(radius=.0135,location=(s*a[0],0,a[2])); o=bpy.context.object; o.data.materials.append(st); o.parent=e
        cyl((s*.385,0,0),(s*.40,0,0),.030,st,e,.002); cyl((s*.405,0,0),(s*.455,0,0),plate,RUB(),e,.010,96); cyl((s*.456,0,0),(s*.459,0,0),plate*.5,ACC(),e); cyl((s*.47,0,0),(s*.49,0,0),.026,st,e,.002)
    return e
def bench(base,R,n,up=.92,seat=0.,wide=.28,legs=True):
    """pad for a lying figure. base: top of the pad under the hips; R: body rotation (local Z runs towards the head); n: pad normal"""
    pad,fr,rb=PAD(),FRAME(),RUB(); u=R@Vector((0,0,1)); flat=abs(n.z)>.97 or n.y>0
    lo=-.12 if flat else .03
    c=base+u*((lo+up)/2)-n*.035; box(c,(wide,.07,up-lo),pad,None,.022,R)
    if not flat: box(base+Vector((0,-.10,-.035)),(wide,.34,.07),pad,None,.022)
    a=base+u*(up*.72)-n*.07; b=base+Vector((0,-.05,-.07))
    for q in(a,b):
        box((0,q.y,q.z/2),(.06,.06,q.z),fr); box((0,q.y,.025),(.46,.07,.05),fr)
    box((0,(a.y+b.y)/2,.06),(.05,abs(a.y-b.y),.05),fr)
    if not flat: stretch(rod(.022,fr),b,a)
def stool(z,y,back=None):
    """seat, with an upright back pad when back=(y,tilt,height)"""
    pad,fr=PAD(),FRAME(); box((0,y-.02,z-.035),(.32,.38,.07),pad,None,.024); box((0,y,(z-.07)/2),(.07,.07,z-.07),fr); box((0,y-.12,.025),(.42,.07,.05),fr); box((0,y+.10,.025),(.05,.5,.05),fr); box((0,y+.34,.025),(.42,.07,.05),fr)
    if back: by,t,h=back; R=Matrix.Rotation(math.radians(t),3,'X'); c=Vector((0,by+.035,z+.06+h/2)); box(c,(.29,.07,h),pad,None,.026,R); stretch(rod(.022,fr),(0,y+.10,z-.06),c+Vector((0,.05,0)))
