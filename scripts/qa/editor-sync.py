"""Decode synthetic white-flash / tone cues and assert A/V alignment."""
import array
import json
import subprocess
import sys

path = sys.argv[1]
expected = [float(x) for x in sys.argv[2:]]
def run(*cmd):
    return subprocess.check_output(cmd)
data = json.loads(run("ffprobe","-v","error","-select_streams","v:0","-show_frames",
                      "-show_entries","frame=best_effort_timestamp_time","-of","json",path))
pts = [float(f["best_effort_timestamp_time"]) for f in data["frames"]]
luma = run("ffmpeg","-v","error","-i",path,"-map","0:v:0","-vf","scale=1:1,format=gray",
           "-fps_mode","passthrough","-f","rawvideo","-")
assert len(luma) == len(pts), (len(luma),len(pts))
video = [pts[i] for i,p in enumerate(luma) if p>220 and (i==0 or luma[i-1]<=220)]
samples = array.array("h",run("ffmpeg","-v","error","-i",path,"-map","0:a:0","-ac","1","-ar","48000",
                              "-f","s16le","-"))
if sys.byteorder != "little":
    samples.byteswap()
# 5ms windows, no requirement to decode the sine phase.
audio = []
on = False
for i in range(0,len(samples)-240,240):
    loud = sum(abs(x) for x in samples[i:i+240])/240 > 350
    if loud and not on:
        if not audio or i/48000-audio[-1]>.15:
            audio.append(i/48000)
    on = loud
print(f"{path}: expected={expected}; video={video}; audio={audio}",flush=True)
assert len(video)==len(audio)==len(expected),"Missing or duplicated cue"
for target,v,a in zip(expected,video,audio):
    assert abs(v-target)<=.1,(target,v,"video timestamp")
    assert abs(a-target)<=.1,(target,a,"audio timestamp")
    assert abs(v-a)<=.1,(v,a,"AV sync")
