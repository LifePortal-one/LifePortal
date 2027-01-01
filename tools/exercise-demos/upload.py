"""upload.py clips_dir [exercise ...] : sends finished clips to the app's storage and shows them in the app.

Needs DEMO_UPLOAD_KEY, from the assistant connector's get_exercise_demo_upload_key (team only, 12 hours).
Without names it sends every exercise whose four clips are in clips_dir and have changed since the last time.
DEMO_API overrides the address. Python's standard library only."""
import hashlib,json,os,sys,urllib.request
from concurrent.futures import ThreadPoolExecutor
API=os.environ.get('DEMO_API','https://lifeportal.one/api'); KEY=os.environ['DEMO_UPLOAD_KEY']
PILOT={'squat':'fedb:Barbell_Squat','curl':'fedb:Dumbbell_Bicep_Curl','pushup':'fedb:Pushups','plank':'fedb:Plank','pushdown':'fedb:Triceps_Pushdown','dip':'fedb:Dip_Machine'}
# the same movement under another name in the catalogue: it gets the clips of the exercise on the right
SAME={'fedb__'+a:b if '__' in b else 'fedb__'+b for a,b in {'Incline_Push-Up_Medium':'Incline_Push-Up','Push-Ups_With_Feet_Elevated':'Decline_Push-Up','Barbell_Shoulder_Press':'Seated_Barbell_Military_Press','Dumbbell_Shoulder_Press':'Seated_Dumbbell_Press',
'Lying_Triceps_Press':'EZ-Bar_Skullcrusher','Preacher_Curl':'lp__EZ_Bar_Preacher_Curl','Front_Squat_Clean_Grip':'Front_Barbell_Squat','Incline_Dumbbell_Bench_With_Palms_Facing_In':'Hammer_Grip_Incline_DB_Bench_Press','Standing_One-Arm_Dumbbell_Triceps_Extension':'Dumbbell_One-Arm_Triceps_Extension',
'Overhead_Cable_Curl':'High_Cable_Curls','Rope_Crunch':'Cable_Crunch','Knee_Hip_Raise_On_Parallel_Bars':'lp__Captains_Chair_Knee_Raise','Decline_Smith_Press':'Smith_Machine_Decline_Press',
'Olympic_Squat':'Barbell_Full_Squat','Axle_Deadlift':'Barbell_Deadlift','Clean_Deadlift':'Barbell_Deadlift','Cable_Rope_Overhead_Triceps_Extension':'Triceps_Overhead_Extension_with_Rope',
'Bench_Press_-_Powerlifting':'Barbell_Bench_Press_-_Medium_Grip','Barbell_Guillotine_Bench_Press':'Neck_Press','Suspended_Row':'Inverted_Row_with_Straps','Speed_Squats':'Barbell_Full_Squat','Speed_Box_Squat':'Box_Squat','Standing_Bent-Over_Two-Arm_Dumbbell_Triceps_Extension':'Tricep_Dumbbell_Kickback','Seated_Leg_Tucks':'Seated_Flat_Bench_Leg_Pull-In','Barbell_Walking_Lunge':'Barbell_Lunge','Seated_Two-Arm_Palms-Up_Low-Pulley_Wrist_Curl':'Cable_Wrist_Curl','Dumbbell_Prone_Incline_Curl':'Spider_Curl','Double_Kettlebell_Jerk':'Two-Arm_Kettlebell_Jerk','Double_Kettlebell_Alternating_Hang_Clean':'Alternating_Hang_Clean','Bent_Over_Two-Arm_Long_Bar_Row':'T-Bar_Row_with_Handle','One-Arm_Long_Bar_Row':'Bent_Over_One-Arm_Long_Bar_Row','Janda_Sit-Up':'Sit-Up','Floor_Glute-Ham_Raise':'Natural_Glute_Ham_Raise','Dumbbell_Raise':'Standing_Dumbbell_Upright_Row','Flexor_Incline_Dumbbell_Curls':'Incline_Dumbbell_Curl','Lying_One-Arm_Lateral_Raise':'Dumbbell_Lying_One-Arm_Rear_Lateral_Raise'}.items()}
files=lambda folder,n: [f'{folder}/{SAME.get(n,n)}_{f}_{m}.mp4' for f,m in CLIPS]
CLIPS=[(f,m) for f in('male','female') for m in('light','dark')]

def ask(url,body,headers,method='POST'):
    with urllib.request.urlopen(urllib.request.Request(url,body,{'user-agent':'exercise-demos',**headers},method=method),timeout=60) as r: return r.read()
def api(path,body): return json.loads(ask(f'{API}/training/exercise-demos/{path}',json.dumps(body).encode(),{'content-type':'application/json','x-demo-upload-key':KEY}))

def send(folder,name):
    data={c:open(p,'rb').read() for c,p in zip(CLIPS,files(folder,name))}
    exercise=PILOT.get(name) or name.replace('__',':')
    made=api('links',{'exercise':exercise,'clips':[{'figure':f,'mode':m,'bytes':len(d)} for (f,m),d in data.items()]})
    for link in made['links']: ask(link['url'],data[link['figure'],link['mode']],link['headers'],'PUT')
    return api('finish',{'exercise':exercise,'version':made['version']})['name']

def main():
    folder,names=sys.argv[1],sys.argv[2:]; note=f'{folder}/uploaded.json'
    sent=json.load(open(note)) if os.path.exists(note) else {}
    have=lambda n: all(map(os.path.exists,files(folder,n)))
    mark=lambda n: hashlib.sha256(b''.join(open(p,'rb').read() for p in files(folder,n))).hexdigest()
    todo=names or sorted({x[:-len('_male_light.mp4')] for x in os.listdir(folder) if x.endswith('_male_light.mp4')}|set(SAME))
    todo=[n for n in todo if have(n) and (names or sent.get(n)!=mark(n))]
    def one(n):
        try: shown=send(folder,n); return n,mark(n),shown
        except Exception as e: return n,None,f'{e} {e.read().decode()[:300] if hasattr(e,"read") else ""}'
    failed=0
    with ThreadPoolExecutor(4) as pool:
        for n,m,text in pool.map(one,todo):
            print('sent  ' if m else 'FAILED',n,text,flush=True)
            if m: sent[n]=m; json.dump(sent,open(note,'w'))
            else: failed+=1
    print(len(todo)-failed,'sent,',failed,'failed'); sys.exit(1 if failed else 0)
if __name__=='__main__': main()
