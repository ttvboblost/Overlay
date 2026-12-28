import os, subprocess, tempfile
from pathlib import Path
from backend.video_editor.worker import check_audio
from backend.video_editor.transcribe import transcribe, srt
from backend.video_editor.highlights import suggest

def validate():
    stage = 'fixture'
    try:
        with tempfile.TemporaryDirectory() as tmp:
            story = Path(tmp) / 'story.txt'
            story.write_text("We have one final round and just forty seconds to win this match. Our entire team is out and I only have one health point. Two opponents are guarding the bridge and there is no way through the front entrance. If I run directly at them we lose everything. Here comes the gamble. Watch what happens if I let the other team hear my footsteps near the stairs. They think I am going upstairs, but I am actually dropping down to the courtyard. Now I can see both players crossing the bridge. I have to wait until the second player is past the corner. There goes the first one. The last player is turning around. Three seconds left. We just won the championship with a single health point! The trick is to use sound to make your opponent look in the wrong direction.")
            media = str(Path(tmp) / 'test.m4a')
            subprocess.run(['ffmpeg','-v','error','-f','lavfi','-i',f'flite=textfile={story}:voice=slt','-ar','16000','-ac','1','-c:a','aac',media],check=True,timeout=30)
            check_audio(media)
            duration = float(subprocess.check_output(['ffprobe','-v','error','-show_entries','format=duration','-of','csv=p=0',media]))
            assert 32 < duration < 60
            print('BLS_VALIDATION audio_ok',round(duration,2),flush=True)
            if os.getenv('BLS_FIXTURE_ONLY')=='1': return
            from openai import OpenAI
            client = OpenAI(timeout=90, max_retries=0)
            stage = 'whisper'
            words = transcribe(media,client=client,consent=True)
            assert len(words)>40 and words[-1].end_ms > 30000
            print('BLS_VALIDATION whisper_ok',len(words),flush=True)
            stage = 'highlights'
            picks = suggest(words,'vertical',client=client,model=os.environ.get('BLS_EDITOR_MODEL') or 'gpt-4.1-mini')
            assert picks
            for clip in picks:
                assert 0 <= clip.start_ms < clip.end_ms <= duration*1000+100
                assert 30000 <= clip.end_ms - clip.start_ms <= 60000
                assert '-->' in srt(clip)
            print('BLS_VALIDATION PASS',len(picks),picks[0].end_ms-picks[0].start_ms,flush=True)
    except Exception as exc:
        code = getattr(exc,'code',None)
        # Classify only known billing and traffic errors. Never log the response body.
        body = getattr(exc, 'body', None)
        if isinstance(body, dict):
            details = body.get('error', body)
            if isinstance(details, dict):
                code = code or details.get('code') or details.get('type')
        if getattr(exc, 'status_code', None) == 429 and not code:
            message = str(exc).lower()
            if 'quota' in message or 'billing' in message or 'credit balance' in message:
                code = 'quota_or_billing'
            elif 'requests per' in message or 'tokens per' in message:
                code = 'traffic_limit'
        allowed = ('credit_balance_exhausted','organization_spend_limit_exceeded','api_key_spend_limit_exceeded',
                   'quota_or_billing','traffic_limit','rate_limit_reached','billing_not_active','invalid_api_key','insufficient_quota','rate_limit_exceeded','model_not_found','invalid_request_error','invalid_json_schema','billing_hard_limit_reached')
        print('BLS_VALIDATION FAIL',stage,type(exc).__name__,getattr(exc,'status_code',None),code if code in allowed else 'unspecified',flush=True)
        raise SystemExit(1)
if __name__ == "__main__":
    validate()
