"""Check complementary source gains and timing in the synthetic transition."""
import array
import math
import subprocess
import sys

samples = array.array("h", subprocess.check_output([
    "ffmpeg", "-v", "error", "-i", sys.argv[1], "-map", "0:a:0",
    "-ac", "1", "-ar", "48000", "-f", "s16le", "-"
]))
if sys.byteorder != "little":
    samples.byteswap()

def amplitude(time, freq):
    start = int((time-.05)*48000)
    values = samples[start:start+4800]
    assert len(values) == 4800
    phase = 2*math.pi*freq/48000
    return math.hypot(
        sum(v*math.cos(i*phase) for i,v in enumerate(values)),
        sum(v*math.sin(i*phase) for i,v in enumerate(values))
    ) / len(values)

red, blue = amplitude(.5,440), amplitude(2.7,880)
assert min(red,blue)>100, (red,blue)
cross_red,cross_blue = amplitude(1.6,440)/red,amplitude(1.6,880)/blue
print(f"mid-transition amplitudes: {cross_red:.3f}, {cross_blue:.3f}")
assert .25<cross_red<.75 and .25<cross_blue<.75, (cross_red,cross_blue)
assert amplitude(.5,880)<blue*.1 and amplitude(2.7,440)<red*.1
assert max(abs(v) for v in samples)<32767, "audio clipped"
