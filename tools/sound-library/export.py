"""Build the app's sound library from free recordings.

  COHEREAH_SAMPLES=/path/to/samples python3 export.py

Reads the sample sets listed in SOURCES.md, writes Ogg Opus files to app/public/sounds/ and the
catalog to app/src/audio/library/catalog.gen.ts. Deterministic: same inputs, same files.
"""
import sys, warnings, subprocess, json, shutil; warnings.filterwarnings('ignore'); sys.path.insert(0,'.')
import music
from music import *
ROOT_DIR=os.path.abspath(os.path.join(os.path.dirname(__file__),'..','..'))
OUT=os.path.join(ROOT_DIR,'app','public','sounds'); GEN=os.path.join(ROOT_DIR,'app','src','audio','library','catalog.gen.ts')
TARGET=0.085
B['strings']={**{k:v for k,v in B['cello'].items() if k<=57},**{k:v for k,v in B['viola'].items() if k>57}}
PAT={'roll':roll_melody,'bass':bass_chord_mel,'wave':wave,'sparse':sparse,'line':line,'swells':swells}
SUST={'line','swells'}
# id, name, description, bank, shift, cut, ext, pattern, params, wet
MUSIC=[
 ('piano-upright','Soft upright piano','Bass, chord, one melody note','upright',0,2500,2,'bass',dict(prog=1),0.34),
 ('piano-grand','Grand piano','Slow rising and falling chords','grand',0,3000,2,'wave',dict(prog=2),0.36),
 ('harp-concert','Concert harp','Rolled chords and a short melody','harp',0,3500,2,'roll',dict(prog=0),0.38),
 ('harp-folk','Folk harp','Smaller, closer, rippling','folkharp',0,3500,2,'wave',dict(prog=0,step=0.5,bar=6.2),0.38),
 ('strings','String swells','Cello and viola chords that breathe','strings',0,2600,2,'swells',dict(prog=0,g=0.5,high=True),0.42),
 ('violin','Solo violin','One singing line, played soft','violin',0,3200,2,'line',dict(which=0,g=0.5),0.42),
 ('flute','Flute','Breathy single line','flute',12,3500,2,'line',dict(which=1,g=0.5),0.42),
 ('clarinet','Clarinet','Round and woody, low','clarinet',-12,3000,2,'line',dict(which=2,g=0.5),0.4),
 ('french-horn','French horn','Distant and warm','horn',-12,2400,2,'line',dict(which=0,g=0.5,att=1.2),0.45),
 ('recorder','Wooden recorder','Simple, plain, hollow','recorder',0,3500,2,'line',dict(which=2,g=0.45),0.42),
 ('ocarina','Ocarina','Soft clay flute','ocarina',0,3200,2,'line',dict(which=1,g=0.45),0.42),
 ('organ','Quiet organ','Slow chapel chords','organ',0,2600,2,'swells',dict(prog=1,g=0.45,high=False),0.4),
 ('glass-harmonica','Singing glasses','Rubbed wine glasses, like bowls','glass',12,4000,2,'line',dict(which=1,g=0.5,second=True,att=1.5),0.45),
 ('vibraphone-bowed','Bowed vibraphone','Long glowing metal notes','vibesbow',0,3500,2,'line',dict(which=0,g=0.5,second=True,att=1.2),0.42),
 ('vibraphone','Vibraphone','Soft mallets, slow shimmer','vibes',0,3500,2,'sparse',dict(prog=1,step=1.7,dyad=True),0.4),
 ('marimba','Marimba','Warm wooden notes','marimba',0,3000,2,'wave',dict(prog=3,step=0.55,bar=6.2),0.36),
 ('kalimba','Kalimba','Thumb piano, gentle ripple','kalimba',12,4200,2,'wave',dict(prog=1,step=0.42,bar=5.8),0.36),
 ('kalimba-high','Small kalimba','Higher, sparse','kalimba2',12,4200,2,'sparse',dict(prog=2,step=1.2,bass=False),0.38),
 ('dan-tranh','Dan tranh','Vietnamese zither, like a koto','dantranh',0,3800,2,'roll',dict(prog=2,gap=0.3,bar=8.5),0.38),
 ('psaltery','Psaltery','Plucked, delicate','psaltery',0,2800,2,'sparse',dict(prog=3,step=1.5,bass=False,dyad=True),0.4),
 ('balafon','Balafon','West African wooden keys','balafon',0,3500,2,'wave',dict(prog=0,step=0.38,bar=5.5),0.36),
 ('glockenspiel','Glockenspiel','Small bell notes, lowered an octave','glock',-12,1700,14,'sparse',dict(prog=0,step=2.0,g=0.4,bass=False),0.42),
 ('hand-chimes','Hand chimes','Soft round bell tones','handchimes',0,4200,2,'sparse',dict(prog=1,step=1.9,g=0.5,dyad=True),0.42),
]
def opus(x,path,kbps=80):
    os.makedirs(os.path.dirname(path),exist_ok=True)
    wavfile.write('/tmp/_cohereah.wav',SR,(np.clip(x,-1,1)*32767).astype(np.int16))
    subprocess.run(['ffmpeg','-loglevel','error','-y','-i','/tmp/_cohereah.wav','-c:a','libopus','-b:a',f'{kbps}k','-map_metadata','-1','-fflags','+bitexact','-flags:a','+bitexact',path],check=True)
def rms_active(x):
    e=np.sqrt(np.convolve((x**2).mean(1),np.ones(SR//2)/(SR//2),'same')); act=e>e.max()*0.15; return np.sqrt((x[act]**2).mean())
class Rec:
    """Stands in for music.R to list every note a pattern can ask for."""
    def __init__(s,lo,hi,shift): s.lo,s.hi,s.shift=lo,hi,shift; s.notes=set(); s.rng=np.random.default_rng(0); s.secs=1e9
    def h(s): return 0
    def p(s,t,m,g,pan=0,rel=2.5,maxs=10): s.notes.add(fold(m+s.shift,s.lo,s.hi))
    def s_(s,t,m,d,g,pan=0,att=1.2,rel=2.2): s.notes.add(fold(m+s.shift,s.lo,s.hi))
def extend(x,n):
    if len(x)>=n: return x[:n].copy()
    a=int(1.0*SR); e=len(x)-int(0.8*SR); xf=int(0.7*SR); body=x[a:e]; y=x[:e].copy()
    while len(y)<n:
        w=rc(xf)[:,None]; y[-xf:]=y[-xf:]*(1-w)+body[:xf]*w; y=np.concatenate([y,body[xf:]])
    return y[:n].copy()
def build_music():
    out=[]
    for id_,name,desc,bank,shift,cut,ext,pat,params,wet in MUSIC:
        b=B[bank]; lo,hi=min(b)-ext,max(b)+2
        rec=Rec(lo,hi,shift)
        for v in range(4):
            q=dict(params)
            if 'prog' in q: q['prog']=v
            if 'which' in q: q['which']=v%3
            PAT[pat](rec,**q)
        # a whole octave of transposition follows the alpha peak: every note may move by -6..+6 semitones
        need=set()
        for m in rec.notes:
            for d in range(-6,7): need.add(fold(m+d,lo,hi))
        # the app writes more variations than the reference patterns: keep every recording across the range used, a third either side
        keys=sorted(k for k in b if min(need)-7<=k<=max(need)+7)
        sust=pat in SUST
        for i,k in enumerate(keys):
            x=load(b[k])
            x=lp(x,cut if sust else cut*(1+(k-60)/48))
            if sust:
                x=extend(x,int(10*SR)); f=int(0.2*SR); x[-f:]*=(1-rc(f))[:,None]
            else:
                x=x[:int(9*SR)].copy(); a=int(0.012*SR); x[:a]*=rc(a)[:,None]; r=min(int(2.5*SR),len(x)); x[-r:]*=(1-rc(r))[:,None]
            opus(x,f'{OUT}/music/{id_}/{i}.ogg')
        r=music.R(id_,bank,shift,cut,seed=len(id_),wet=wet,ext=ext); PAT[pat](r,**params)
        gain=TARGET/rms_active(reverb(r.o,wet=wet))
        out.append(dict(id=id_,name=name,desc=desc,kind='sustain' if sust else 'pluck',pattern=pat,params=params,shift=shift,lo=round(float(lo),2),hi=round(float(hi),2),gain=round(float(gain),3),wet=wet,keys=[round(float(k),2) for k in keys]))
        print('music',id_,len(keys),'samples gain',round(float(gain),2))
    return out
I=C+'Idiophones/Struck Idiophones/'; M=SAMPLES+'moodist/public/sounds/'; Bk=SAMPLES+'blanket/data/resources/sounds/'
def strike(fn,secs=12):
    o=np.zeros((secs*SR,2)); fn(o,0.0); return o
def raw(path,cut=6000,maxs=8):
    def f(o,t):
        x=load(path)[:int(maxs*SR)].copy(); x=lp(x,cut); a=int(0.01*SR); x[:a]*=rc(a)[:,None]; r=min(len(x),int(2*SR)); x[-r:]*=(1-rc(r))[:,None]; place(o,x,t,1.0)
    return f
def notes(bank,ms,gap=0.0,cut=4200,g=0.6,ext=2,maxs=9):
    b=B[bank]; lo,hi=min(b)-ext,max(b)+2
    def f(o,t):
        for i,m in enumerate(ms): pluck(o,b,t+gap*i,fold(m,lo,hi),g,cut=cut,pan=-0.2+0.4*i/max(1,len(ms)-1),maxs=maxs,rel=3)
    return f
def clip(path,start,secs):
    subprocess.run(['ffmpeg','-loglevel','error','-y','-ss',str(start),'-t',str(secs),'-i',path,'-ar',str(SR),'-ac','2','/tmp/_cohereah_in.wav'],check=True)
    sr,x=wavfile.read('/tmp/_cohereah_in.wav'); return x/32768.
CHIMES=[
 ('singing-bowl','Singing bowl','Deep bowl, long ring',False,lambda: clip(M+'things/singing-bowl.mp3',0,16)),
 ('hand-chime','Hand chime','Two soft notes',True,lambda: strike(notes('handchimes',[76,83],0.05))),
 ('tubular-bell','Tubular bell','One church-like bell',True,lambda: strike(notes('tubular',[64],cut=3500,maxs=12),14)),
 ('nepal-bell','Nepalese hand bell','Small bright bell',False,lambda: strike(raw(I+'Hand Bells, Nepalese/HB_2.wav'))),
 ('finger-cymbals','Finger cymbals','Like tingsha',False,lambda: strike(raw(I+'Finger Cymbals/Fing_Cymb.wav'))),
 ('gong','Soft gong','Low and wide',False,lambda: strike(raw(I+'Gong 1/gong_p.wav',cut=3500,maxs=10),14)),
 ('wind-chimes','Wind chimes, sweep','One rising sweep',False,lambda: strike(raw(I+'Mark Trees/Legacy/windchimes_slowAsc1.wav'))),
 ('wind-chimes-garden','Wind chimes, garden','Loose chimes in a breeze',False,lambda: clip(M+'things/wind-chimes.mp3',5,14)),
 ('bell-tree','Bell tree','A shimmer of small bells',False,lambda: strike(raw(I+'Bell Tree/Stroke/BellTree_Stroke_3_Mid.wav'))),
 ('glass','Singing glass','One rubbed glass note',True,lambda: strike(lambda o,t: sustain(o,B['glass'],t,83,3.0,0.6,att=0.8,rel=2.5,cut=4000))),
 ('glockenspiel','Glockenspiel','Three small notes',True,lambda: strike(notes('glock',[76,80,83],0.22,cut=1900,ext=14))),
 ('vibraphone','Vibraphone','Three notes rising',True,lambda: strike(notes('vibes',[64,71,76],0.18))),
 ('kalimba','Kalimba','Four plucked notes',True,lambda: strike(notes('kalimba',[76,80,83,88],0.2))),
 ('marimba','Marimba','Three wooden notes',True,lambda: strike(notes('marimba',[52,59,64],0.2,cut=3000))),
 ('harp-glide','Harp glide','One sweep up the harp',True,lambda: strike(notes('harp',[52,54,56,59,61,64,66,68,71,73,76],0.09,cut=3500,g=0.5))),
 ('piano','Piano','One soft open chord',True,lambda: strike(notes('grand',[52,64,71],0.06,cut=3000))),
 ('ocean-drum','Ocean drum','Like a rain stick',False,lambda: strike(raw(C+'Membranophones/Other Membranophones/Ocean Drum/OceanDrum_Sus_1_Mid.wav',cut=5000,maxs=7))),
]
def build_chimes():
    out=[]
    for id_,name,desc,pitched,fn in CHIMES:
        x=fn(); e=np.abs(x).max(1); last=len(e)-np.argmax(e[::-1]>e.max()*0.002); x=x[:min(len(x),last+SR//4)].copy()
        f=min(len(x)//4,int(1.0*SR)); x[-f:]*=(1-rc(f))[:,None]
        x=x*(0.07/rms_active(x)); x=np.tanh(x/0.6)*0.6
        opus(x,f'{OUT}/chime/{id_}.ogg'); out.append(dict(id='chime-'+id_,name=name,desc=desc,pitched=pitched,file=f'chime/{id_}.ogg',seconds=round(len(x)/SR,1)))
        print('chime',id_,round(len(x)/SR,1),'s')
    return out
# id, name, file, start, licence
NATURE=[('birds-morning','Morning birds',Bk+'birds.ogg',5,'CC0'),('forest-birds','Forest birds',M+'animals/birds.mp3',5,'free'),('jungle','Jungle',M+'nature/jungle.mp3',20,'free'),
 ('seagulls','Seagulls',M+'animals/seagulls.mp3',0,'free'),('owl','Owl',M+'animals/owl.mp3',0,'free'),('frogs','Frogs',M+'animals/frog.mp3',5,'free'),
 ('crickets','Crickets',Bk+'summer-night.ogg',0,'PD'),('night-crickets','Night crickets',M+'animals/crickets.mp3',10,'free'),('night-village','Night village',M+'places/night-village.mp3',10,'free'),
 ('whale','Whale song',M+'animals/whale.mp3',0,'free'),('stream','Stream',Bk+'stream.ogg',10,'CC0'),('river','River',M+'nature/river.mp3',10,'free'),
 ('waterfall','Waterfall',M+'nature/waterfall.mp3',0,'free'),('droplets','Water droplets',M+'nature/droplets.mp3',0,'free'),('lake-boat','Lake, water lapping',Bk+'boat.ogg',0,'CC0'),
 ('ocean-waves','Ocean waves',Bk+'waves.ogg',10,'CC BY'),('beach-waves','Beach waves',M+'nature/waves.mp3',10,'free'),('light-rain','Light rain',M+'rain/light-rain.mp3',10,'free'),
 ('rain','Steady rain',Bk+'rain.ogg',10,'CC BY'),('heavy-rain','Heavy rain',M+'rain/heavy-rain.mp3',0,'free'),('rain-on-leaves','Rain on leaves',M+'rain/rain-on-leaves.mp3',0,'free'),
 ('rain-on-tent','Rain on a tent',M+'rain/rain-on-tent.mp3',5,'free'),('rain-on-window','Rain on a window',M+'rain/rain-on-window.mp3',0,'free'),('thunder','Thunder',M+'rain/thunder.mp3',0,'free'),
 ('storm','Storm',Bk+'storm.ogg',0,'CC BY'),('wind','Wind',Bk+'wind.ogg',0,'CC0'),('howling-wind','Howling wind',M+'nature/howling-wind.mp3',0,'free'),
 ('wind-in-trees','Wind in trees',M+'nature/wind-in-trees.mp3',0,'free'),('fireplace','Fireplace',Bk+'fireplace.ogg',0,'PD'),('campfire','Campfire',M+'nature/campfire.mp3',5,'free')]
def build_nature():
    out=[]
    for id_,name,path,start,lic in NATURE:
        x=clip(path,start,63); xf=min(int(3*SR),len(x)//4); n=len(x)-xf
        w=rc(xf)[:,None]; y=x[:n].copy(); y[:xf]=x[:xf]*np.sqrt(w)+x[n:n+xf]*np.sqrt(1-w)   # the end folds into the start: a seamless loop
        y=y*(0.06/rms_active(y)); y=np.tanh(y/0.6)*0.6
        opus(y,f'{OUT}/nature/{id_}.ogg',64); out.append(dict(id='nature-'+id_,name=name,file=f'nature/{id_}.ogg',seconds=round(len(y)/SR,1),licence=lic))
        print('nature',id_,round(len(y)/SR,1),'s')
    return out
if __name__=='__main__':
    shutil.rmtree(OUT,ignore_errors=True)
    cat=dict(music=build_music(),chimes=build_chimes(),nature=build_nature())
    os.makedirs(os.path.dirname(GEN),exist_ok=True)
    open(GEN,'w').write('// Generated by tools/sound-library/export.py. Do not edit by hand.\n/* eslint-disable */\nexport const LIBRARY_DATA = '+json.dumps(cat,indent=1)+' as const;\n')
    tot=sum(os.path.getsize(os.path.join(d,f)) for d,_,fs in os.walk(OUT) for f in fs); print('total MB',round(tot/1e6,1))
