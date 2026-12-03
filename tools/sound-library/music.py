import sys, warnings; warnings.filterwarnings('ignore'); sys.path.insert(0,'.')
from banks import *
# naming fix: most sets call middle C "C3"; these four already use C4
for n in list(B):
    if n not in ('upright','harp','grand','violin'): B[n]={k+12:v for k,v in B[n].items()}
B['horn']={k:v for k,v in B['horn'].items() if k<=62}   # nothing recorded between 60 and 74: the horn stays low
B['balafon']={k:v for k,v in B['balafon'].items() if k<=80}   # one stray high note, an octave above the rest
B['kalimba']={k+12:v for k,v in gbank(C+'Idiophones/Plucked Idiophones/Kalimba, Tanzania/*.wav').items()}
B['ocarina']={k+12:v for k,v in gbank(C+'Aerophones/Edge-blown Aerophones/Ocarina, Typical/**/*.wav').items()} or B.get('ocarina',{})
def peakmidi(x):
    x=x[int(0.05*SR):int(0.05*SR)+32768].mean(1); X=np.abs(np.fft.rfft(x*np.hanning(len(x)),131072)); f=np.fft.rfftfreq(131072,1/SR); X[f<80]=0
    return 69+12*np.log2(f[np.argmax(X)]/440)
for n in ('glass','kalimba','kalimba2'):
    nb={}
    for k,v in B[n].items():
        p=peakmidi(load(v)); nb[p if abs(p-k)<1.5 else k]=v
    B[n]=nb
TUNE=163.2/164.814
CH={'I':(40,[56,59,64]),'IV':(45,[57,61,64]),'vi':(49,[56,61,64]),'V':(47,[54,59,63])}
PROGS=[['I','IV','vi','V','I'],['I','IV','I','V','I'],['I','vi','IV','V','I'],['IV','I','V','vi','I']]
MELS=[[71,68,64],[66,68,73,71],[76,73,71,68],[64,66,68],[68,71,76],[73,71,68,64]]
LINES=[[(64,3),(68,3),(71,4.5),(None,2.2),(73,3),(71,3),(68,5),(None,2.5),(66,3),(64,6)],
       [(71,4),(73,2.5),(76,5),(None,2.5),(73,3),(71,2.5),(68,5),(None,2.2),(64,6)],
       [(68,3.5),(66,2.5),(64,5),(None,2.5),(68,3),(71,3),(73,5),(None,2),(71,3),(68,6)]]
def fold(m,lo,hi):
    while m<lo: m+=12
    while m>hi: m-=12
    return m
class R:
    def __init__(s,name,bank,shift=0,cut=3200,seed=1,wet=0.38,secs=34,ext=2):
        s.name=name; s.b=B[bank]; s.lo=min(s.b)-ext; s.hi=max(s.b)+2; s.shift=shift; s.cut=cut
        s.rng=np.random.default_rng(seed); s.o=np.zeros((secs*SR,2)); s.wet=wet; s.secs=secs
    def h(s): return s.rng.uniform(-0.018,0.018)
    def p(s,t,m,g,pan=0,rel=2.5,maxs=10):
        if t<s.secs-3: pluck(s.o,s.b,t+s.h(),fold(m+s.shift,s.lo,s.hi),g*s.rng.uniform(0.9,1.05),pan=pan,cut=s.cut,maxs=maxs,rel=rel)
    def s_(s,t,m,d,g,pan=0,att=1.2,rel=2.2):
        if t+d<s.secs-2: sustain(s.o,s.b,t,fold(m+s.shift,s.lo,s.hi),d,g,pan=pan,att=att,rel=rel,cut=s.cut)
    def done(s):
        x=finish(reverb(s.o,wet=s.wet),'out/'+s.name,tune=TUNE); return x
def roll_melody(r,prog=0,gap=0.36,bar=9.5):
    for k,c in enumerate(PROGS[prog]):
        t=1.5+bar*k; b,chd=CH[c]; ch=[b,b+7,b+12]+chd
        for i,m in enumerate(ch): r.p(t+gap*i,m,0.5*(0.8+0.04*i),pan=-0.3+0.1*i)
        e=t+gap*len(ch)
        for i,m in enumerate(MELS[(k+prog)%len(MELS)][:3]): r.p(e+0.5+i*1.1,m+0,0.6,pan=0.15)
def bass_chord_mel(r,prog=1,bar=4.5):
    for k,c in enumerate(PROGS[prog]+PROGS[(prog+1)%4]):
        t=1.5+bar*k+(3.5 if k>=4 else 0); b,chd=CH[c]
        r.p(t,b,0.6,pan=-0.2,rel=4,maxs=12)
        for i,m in enumerate(chd): r.p(t+1.5+0.045*i,m,0.42)
        for i,m in enumerate(MELS[k%len(MELS)][:1+(k%3==2)]): r.p(t+3.0+i*0.75,m,0.55,pan=0.2)
def wave(r,prog=2,step=0.6,bar=6.5,g=0.5):
    for k,c in enumerate(PROGS[prog]):
        t=1.5+bar*k; b,chd=CH[c]; seq=[b+12,chd[0],chd[1],chd[2],chd[0]+12,chd[2],chd[1]]
        for i,m in enumerate(seq): r.p(t+step*i,m,g*(1.0 if i in(0,4) else 0.8),pan=-0.3+0.1*i)
def sparse(r,prog=0,step=1.8,g=0.6,bass=True,dyad=False):
    t=1.5
    for k in range(6):
        c=PROGS[prog][k%5]; b,chd=CH[c]; mel=MELS[(k*2+prog)%len(MELS)]
        if bass: r.p(t,b+12,g*0.8,pan=-0.2,rel=4)
        for i,m in enumerate(mel):
            r.p(t+0.3+step*i,m,g,pan=-0.2+0.15*i)
            if dyad and i==len(mel)-1: r.p(t+0.3+step*i+0.05,m-(4 if (m-64)%12 in (4,9) else 3),g*0.7)
        t+=0.3+step*len(mel)+2.6
def line(r,which=0,g=0.6,second=False,att=0.9):
    t=1.5
    for m,d in LINES[which]:
        if m is not None:
            r.s_(t,m,d-0.6,g,att=att,rel=1.8)
            if second and d>=4: r.s_(t+0.4,m-(4 if (m-64)%12 in (4,9) else 3),d-1.0,g*0.6,pan=0.3,att=att,rel=1.8)
        t+=d
def swells(r,prog=0,g=0.5,high=True):
    for k,(c,t,d) in enumerate(zip(PROGS[prog],[1.5,8.0,17.5,24.0,99],[5.5,5.5,5.5,6.0,0])):
        if t>90: break
        b,chd=CH[c]
        r.s_(t,b+12,d,g,pan=-0.3,att=1.6,rel=2.4); r.s_(t+0.1,b+19,d,g*0.8,pan=-0.1,att=1.6,rel=2.4)
        for i,m in enumerate(chd): r.s_(t+0.15+0.1*i,m+(12 if high and i==1 else 0),d,g*0.8,pan=0.1+0.15*i,att=1.6,rel=2.4)
SPEC=[
 ('piano-upright','upright',0,2500,lambda r:bass_chord_mel(r,1),0.34),
 ('piano-grand','grand',0,3000,lambda r:wave(r,2),0.36),
 ('harp-concert','harp',0,3500,lambda r:roll_melody(r,0),0.38),
 ('harp-folk','folkharp',0,3500,lambda r:wave(r,0,step=0.5,bar=6.2),0.38),
 ('violin','violin',0,3200,lambda r:line(r,0,0.5),0.42),
 ('flute','flute',12,3500,lambda r:line(r,1,0.5),0.42),
 ('clarinet','clarinet',-12,3000,lambda r:line(r,2,0.5),0.4),
 ('french-horn','horn',-12,2400,lambda r:line(r,0,0.5,att=1.2),0.45),
 ('recorder','recorder',0,3500,lambda r:line(r,2,0.45),0.42),
 ('organ','organ',0,2600,lambda r:swells(r,1,0.45,high=False),0.4),
 ('glass-harmonica','glass',12,4000,lambda r:line(r,1,0.5,second=True,att=1.5),0.45),
 ('vibraphone-bowed','vibesbow',0,3500,lambda r:line(r,0,0.5,second=True,att=1.2),0.42),
 ('vibraphone','vibes',0,3500,lambda r:sparse(r,1,step=1.7,dyad=True),0.4),
 ('marimba','marimba',0,3000,lambda r:wave(r,3,step=0.55,bar=6.2),0.36),
 ('kalimba','kalimba',12,4200,lambda r:wave(r,1,step=0.42,bar=5.8),0.36),
 ('kalimba-high','kalimba2',12,4200,lambda r:sparse(r,2,step=1.2,bass=False),0.38),
 ('dan-tranh','dantranh',0,3800,lambda r:roll_melody(r,2,gap=0.3,bar=8.5),0.38),
 ('psaltery','psaltery',0,2800,lambda r:sparse(r,3,step=1.5,bass=False,dyad=True),0.4),
 ('balafon','balafon',0,3500,lambda r:wave(r,0,step=0.38,bar=5.5),0.36),
 ('glockenspiel','glock',-12,1700,lambda r:sparse(r,0,step=2.0,g=0.4,bass=False),0.42,14),
 ('ocarina','ocarina',0,3200,lambda r:line(r,1,0.45),0.42),
 ('hand-chimes','handchimes',0,4200,lambda r:sparse(r,1,step=1.9,g=0.5,dyad=True),0.42),
]
if __name__=='__main__':
    os.makedirs('out',exist_ok=True)
    only=sys.argv[1:]
    for name,bank,shift,cut,fn,wet,*e in SPEC:
        if only and name not in only: continue
        if not B[bank]: print(name,'NO SAMPLES'); continue
        r=R(name,bank,shift,cut,seed=len(name),wet=wet,ext=(e[0] if e else 2)); fn(r); x=r.done().mean(1)
        Sx=np.abs(np.fft.rfft(x))**2; f=np.fft.rfftfreq(len(x),1/SR)
        lv=[round(20*np.log10(np.sqrt((x[i*SR*4:(i+1)*SR*4]**2).mean())+1e-9)) for i in range(len(x)//(SR*4))]
        print(f'{name:18s} centroid {int((Sx*f).sum()/Sx.sum()):5d} above4k {Sx[f>4000].sum()/Sx.sum()*100:6.3f}%  levels {lv}')
