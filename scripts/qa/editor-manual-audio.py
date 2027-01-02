"""Measure the separated original, second independent track and linear fades."""
import array
import math
import subprocess
import sys

def decode(path):
    a=array.array("h",subprocess.check_output(["ffmpeg","-v","error","-i",path,
        "-map","0:a:0","-ac","1","-ar","48000","-f","s16le","-"]))
    if sys.byteorder!="little":a.byteswap()
    return a

def amplitude(samples,seconds,freq):
    start=int((seconds-.04)*48000)
    values=samples[start:start+3840]
    assert len(values)==3840
    phase=2*math.pi*freq/48000
    return math.hypot(sum(v*math.cos(i*phase) for i,v in enumerate(values)),
        sum(v*math.sin(i*phase) for i,v in enumerate(values)))/len(values)

mixed,red,blue=map(decode,sys.argv[1:])
a=amplitude(red,1,440);b=amplitude(blue,1,880)
assert a>100 and b>100
m1,m2=amplitude(mixed,1,440),amplitude(mixed,1,880)
print(f"Separate tracks mid-gains: {m1/a:.3f}, {m2/b:.3f}")
assert .70<m1/a<1.30, "extracted original should occur exactly once"
assert .32<m2/b<.68, "second track should have half volume"
for t in [.12,1.88]:
    g1=amplitude(mixed,t,440)/m1;g2=amplitude(mixed,t,880)/m2
    print(f"Fade t={t:.2f}: {g1:.3f}, {g2:.3f}")
    assert .08<g1<.45 and .08<g2<.45, "audible fades must attenuate both tracks"
assert max(abs(v) for v in mixed)<32767, "test mix clipped"
