"""Multilingual speech to Hindi or English. No audio leaves the computer."""
import os
os.environ.setdefault("OMP_NUM_THREADS", "2")
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
from pathlib import Path
import base64
import io
import time
import wave
import re
import numpy as np
import ctranslate2
import sentencepiece
from faster_whisper import WhisperModel
from faster_whisper.vad import get_speech_timestamps, VadOptions
import sherpa_onnx
from piper_tts import PiperVoice, SynthesisConfig
from sound import ToneConverter, fit_speech

HERE = Path(__file__).resolve().parent
WORK = Path(os.environ.get("DUBAHEAD_DATA", HERE / "data")).expanduser().resolve()
MODELS = WORK / "models"
VOICES = {
    'hi': ('hi_IN-pratham-medium', 'hi_IN-priyamvada-medium'),
    'en': ('en_US-ryan-medium', 'en_US-lessac-medium')
}


def wav_bytes(data, sr):
    out = io.BytesIO()
    with wave.open(out, 'wb') as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(sr)
        f.writeframes((np.clip(data, -1, 1) * 31000).astype('<i2').tobytes())
    return out.getvalue()


class VoiceMap:
    """Two online speaker references. This is approximate, especially with music."""
    def __init__(self):
        self.refs = []
        self.source = None
        self.tones = {}
        self.last_speaker = 0
        self.updated = time.monotonic()

    def learn_tone(self, speaker, clip, converter):
        # Ignore tiny interjections, quiet audio, clipping and mixed long passages.
        seconds = len(clip)/16000
        if seconds < 1.35 or np.mean(clip**2)<.00005 or np.mean(np.abs(clip)>.995)>.015:
            return
        if seconds>6:
            clip = clip[:96000]
        prior = self.tones.get(speaker)
        if prior and prior[1]>=10:
            return
        vector = converter.reference(clip)
        weight = min(seconds,6.)
        if prior:
            if np.linalg.norm(vector-prior[0])>1.5*np.linalg.norm(prior[0]):
                return
            vector = (prior[0]*prior[1]+vector*weight)/(prior[1]+weight)
            weight += prior[1]
        self.tones[speaker]=(vector,weight)

    def assign(self, vec):
        vec = vec / max(np.linalg.norm(vec), 1e-8)
        if not self.refs:
            self.refs.append(vec)
            return 0
        scores = np.array(self.refs) @ vec
        i = int(scores.argmax())
        if len(self.refs) == 1 and scores[0] < .32:
            self.refs.append(vec)
            return 1
        if scores[i] >= .38:
            ref = self.refs[i] * .8 + vec * .2
            self.refs[i] = ref / np.linalg.norm(ref)
        return i


class Engine:
    def __init__(self):
        self.asr = WhisperModel(str(MODELS / "multi"), device="cpu", compute_type="int8",
                                cpu_threads=4, num_workers=1, local_files_only=True)
        self.vad = VadOptions(min_silence_duration_ms=380, speech_pad_ms=180,
                              threshold=.38, min_speech_duration_ms=200)
        self.sp = sentencepiece.SentencePieceProcessor(model_file=str(MODELS / "en_hi/sentencepiece.model"))
        self.mt = ctranslate2.Translator(str(MODELS / "en_hi/model"), device="cpu",
                                         compute_type="int8", inter_threads=1, intra_threads=3)
        self.tts = {lang: [PiperVoice.load(MODELS / (name+'.onnx')) for name in pair]
                    for lang, pair in VOICES.items()}
        cfg = sherpa_onnx.SpeakerEmbeddingExtractorConfig(model=str(MODELS / "voice-id.onnx"),
                                                          num_threads=2, provider="cpu")
        self.embed = sherpa_onnx.SpeakerEmbeddingExtractor(cfg)
        self.converter = None

    def speaker(self, data, mapping):
        if len(data) < 11500:
            return mapping.last_speaker
        stream = self.embed.create_stream()
        stream.accept_waveform(sample_rate=16000, waveform=data.copy())
        stream.input_finished()
        if not self.embed.is_ready(stream):
            return 0
        mapping.last_speaker = mapping.assign(np.asarray(self.embed.compute(stream)))
        return mapping.last_speaker

    def translate(self, text):
        inp = self.sp.encode(text, out_type=str)
        out = self.mt.translate_batch([inp], beam_size=2, max_decoding_length=96)[0].hypotheses[0]
        return self.sp.decode(out).strip()

    def speech(self, text, voice, target):
        tts = self.tts[target][voice]
        cfg = SynthesisConfig(length_scale=.935, noise_scale=.42, noise_w_scale=.45)
        parts = [c.audio_float_array for c in tts.synthesize(text, syn_config=cfg)]
        if not parts:
            return None
        data = np.concatenate(parts)
        nz = np.flatnonzero(np.abs(data) > .01)
        if nz.size:
            data = data[max(0, nz[0]-400):nz[-1]+1000]
        return data, tts.config.sample_rate

    def process(self, audio, mapping, mode='auto', lookahead=False, target='hi'):
        if target not in VOICES:
            raise ValueError('Unsupported output language')
        t0 = time.perf_counter()
        used = len(audio)
        source = None
        def result(cues):
            return dict(cues=cues, used=used, source=source, target=target,
                        seconds=round(time.perf_counter()-t0, 3))
        dur = len(audio)/16000
        if dur < .28 or np.max(np.abs(audio)) < .005 or np.mean(audio**2) < .000002:
            return result([])
        spans = get_speech_timestamps(audio, self.vad)
        if not spans:
            return result([])
        speech = np.concatenate([audio[x['start']:x['end']] for x in spans])
        detected, confidence, _ = self.asr.detect_language(audio=speech)
        # Prefer the previous reliable language for short or ambiguous interjections.
        source = detected if confidence >= .60 or not mapping.source else mapping.source
        if confidence >= .60 and len(speech) >= 16000:
            mapping.source = detected
        direct = source == target
        translate_to_en = source != "en" and not direct
        task = "translate" if translate_to_en else "transcribe"
        # Whisper's translated words don't have reliable individual timestamps.
        # For these, split on acoustic pauses before translating whole segments.
        if translate_to_en and lookahead and dur>=4.5:
            gaps=[(a['end']+b['start'])//2 for a,b in zip(spans,spans[1:])]
            used=max((x for x in gaps if x >= len(audio)*.53), default=len(audio))
        segs, _ = self.asr.transcribe(audio[:used], language=source, task=task, beam_size=1, temperature=0,
                                      condition_on_previous_text=False, word_timestamps=True,
                                      vad_filter=True, vad_parameters=self.vad)
        words = []
        for seg in segs:
            if seg.avg_logprob < -1.15 or (seg.no_speech_prob > .72 and seg.avg_logprob < -.65):
                continue
            words.extend(word for word in (seg.words or []) if word.word.strip())
        if not translate_to_en and lookahead and words and dur >= 4.5:
            # Commit only complete words. Prefer a real pause or sentence break.
            choices = []
            for i,w in enumerate(words):
                nxt = words[i+1].start if i+1 < len(words) else dur
                cut = min(w.end + max(0, nxt-w.end)/2, dur-.23)
                if w.end > dur-.2 or cut < dur*.48 or nxt < cut:
                    continue
                score = min(.6,nxt-w.end) + .5*bool(re.search(r'[.!?।]$',w.word.strip())) + .11*cut
                choices.append((score,i+1,cut))
            if choices:
                _,k,cut = max(choices)
                words = words[:k]
                used = int(cut*16000)
        lines = []
        for word in words:
            if not lines or (not translate_to_en and word.start - lines[-1][1] > .36) or re.search(r'[.!?।]$', lines[-1][2].strip()):
                lines.append([word.start, word.end, word.word])
            else:
                lines[-1][1] = word.end
                lines[-1][2] += word.word
        cues = []
        planned = []
        if mode=='match' and self.converter is None:
            self.converter=ToneConverter(MODELS/'converter')
        for start, end, raw in lines:
            end = min(used/16000, end)
            phrase = raw.strip()
            if not phrase or end <= start or not any(c.isalnum() for c in phrase):
                continue
            clip = audio[int(start*16000):int(end*16000)]
            speaker = self.speaker(clip, mapping) if mode in ('auto','match') else int(mode)
            if mode=='match':
                mapping.learn_tone(speaker,clip,self.converter)
            planned.append((float(start),float(end),phrase,speaker))
        for index,(start,end,phrase,speaker) in enumerate(planned):
            # A short greeting lacks a reliable identity. Prefer a full line
            # immediately following it when the prior speaker is farther away.
            if end-start<.72 and index+1<len(planned):
                following,following_end,_,next_speaker=planned[index+1]
                prev_gap=start-planned[index-1][1] if index else float('inf')
                if following_end-following>=.72 and following-end<min(.45,prev_gap):
                    speaker=next_speaker
            # Some multilingual decoders emit English even in Hindi transcription mode.
            # Never send that English sentence straight to a Hindi voice.
            need_hindi = target=='hi' and not re.search(r'[\u0900-\u097f]', phrase)
            line = self.translate(phrase) if need_hindi else phrase
            if not line:
                continue
            voiced = self.speech(line, speaker, target)
            if voiced is None:
                continue
            samples, rate = voiced
            matched = False
            if mode=='match' and speaker in mapping.tones and len(samples)>=1024:
                try:
                    samples = self.converter.convert(samples, mapping.tones[speaker][0])
                    matched = True
                except ValueError:
                    pass
            # Fit the whole phrase into its slot. Borrow at most 180 ms of silence.
            next_at = planned[index+1][0] if index+1<len(planned) else used/16000
            end = min(next_at,used/16000,end+min(.18,max(0.,start+len(samples)/rate-end)))
            if end-start < .075:
                continue
            samples = fit_speech(samples,rate,end-start)
            cues.append(dict(start=round(start,5),end=round(end,5),text=line,matched=matched,
                            english=phrase if need_hindi else '',
                            source=source,target=target,
                            voice=speaker, length=round(len(samples)/rate,5),
                            audio=base64.b64encode(wav_bytes(samples,rate)).decode("ascii")))
        return result(cues)
