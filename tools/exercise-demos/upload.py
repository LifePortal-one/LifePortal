"""upload.py clips_dir [exercise ...] : sends finished clips to the app's storage and shows them in the app.

Needs DEMO_UPLOAD_KEY, from the assistant connector's get_exercise_demo_upload_key (team only, 12 hours).
Without names it sends every exercise whose four clips are in clips_dir and have changed since the last time.
DEMO_API overrides the address. Python's standard library only."""
import hashlib,json,os,sys,urllib.request
from concurrent.futures import ThreadPoolExecutor
API=os.environ.get('DEMO_API','https://lifeportal.one/api'); KEY=os.environ['DEMO_UPLOAD_KEY']
PILOT={'squat':'fedb:Barbell_Squat','curl':'fedb:Dumbbell_Bicep_Curl','pushup':'fedb:Pushups','plank':'fedb:Plank','pushdown':'fedb:Triceps_Pushdown','dip':'fedb:Dip_Machine'}
CLIPS=[(f,m) for f in('male','female') for m in('light','dark')]

def ask(url,body,headers,method='POST'):
    with urllib.request.urlopen(urllib.request.Request(url,body,{'user-agent':'exercise-demos',**headers},method=method),timeout=60) as r: return r.read()
def api(path,body): return json.loads(ask(f'{API}/training/exercise-demos/{path}',json.dumps(body).encode(),{'content-type':'application/json','x-demo-upload-key':KEY}))

def send(folder,name):
    data={(f,m):open(f'{folder}/{name}_{f}_{m}.mp4','rb').read() for f,m in CLIPS}
    exercise=PILOT.get(name) or name.replace('__',':')
    made=api('links',{'exercise':exercise,'clips':[{'figure':f,'mode':m,'bytes':len(d)} for (f,m),d in data.items()]})
    for link in made['links']: ask(link['url'],data[link['figure'],link['mode']],link['headers'],'PUT')
    return api('finish',{'exercise':exercise,'version':made['version']})['name']

def main():
    folder,names=sys.argv[1],sys.argv[2:]; note=f'{folder}/uploaded.json'
    sent=json.load(open(note)) if os.path.exists(note) else {}
    have=lambda n: all(os.path.exists(f'{folder}/{n}_{f}_{m}.mp4') for f,m in CLIPS)
    mark=lambda n: hashlib.sha256(b''.join(open(f'{folder}/{n}_{f}_{m}.mp4','rb').read() for f,m in CLIPS)).hexdigest()
    todo=names or sorted({x[:-len('_male_light.mp4')] for x in os.listdir(folder) if x.endswith('_male_light.mp4')})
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
