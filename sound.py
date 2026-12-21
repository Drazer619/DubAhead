"""Offline speaker tone conversion and pitch-preserving timing."""
import av
import numpy as np
import onnxruntime as ort
from scipy.signal import resample_poly


def fit_speech(samples, rate, seconds):
    """Use FFmpeg's atempo, then make the sample count fit the time slot."""
    size = max(1, int(rate * seconds))
    samples = np.asarray(samples, dtype=np.float32).reshape(-1)
    if not samples.size:
        return np.zeros(size, np.float32)
    ratio = len(samples) / size
    # A brief translation can end in silence rather than stretching out a word.
    speed = max(.87, ratio)
    if abs(speed - 1.0) > .012 and min(len(samples), size) > rate * .09:
        frame = av.AudioFrame.from_ndarray(samples[None, :].copy(), format='flt', layout='mono')
        frame.sample_rate = rate
        frame.pts = 0
        graph = av.filter.Graph()
        first = graph.add_abuffer(sample_rate=rate,format='flt',layout='mono')
        last = first
        steps = max(1, int(np.ceil(np.log2(speed))))
        for _ in range(steps):
            node = graph.add('atempo', f'{speed**(1/steps):.7f}')
            last.link_to(node)
            last = node
        last.link_to(graph.add('abuffersink'))
        graph.configure()
        graph.push(frame)
        graph.push(None)
        parts = []
        while True:
            try:
                parts.append(graph.pull().to_ndarray().reshape(-1))
            except (av.error.EOFError, av.error.BlockingIOError):
                break
        if parts:
            samples = np.concatenate(parts)
    if len(samples) > size:
        # The filter uses discrete windows, so correct the last few milliseconds.
        samples = np.interp(np.linspace(0,len(samples)-1,size), np.arange(len(samples)), samples)
    samples = samples.astype(np.float32,copy=True)
    fade = min(rate//150, len(samples)//3)
    if fade:
        ramp = np.linspace(0,1,fade,dtype=np.float32)
        samples[:fade] *= ramp
        samples[-fade:] *= ramp[::-1]
    return np.pad(samples,(0,size-len(samples)))


class ToneConverter:
    """OpenVoice V2. Reference audio is used locally, never written to disk."""
    def __init__(self, folder):
        options = ort.SessionOptions()
        options.intra_op_num_threads = 4
        options.inter_op_num_threads = 1
        options.add_session_config_entry("session.intra_op.allow_spinning", "0")
        def load(name):
            return ort.InferenceSession(str(folder/name),sess_options=options,providers=['CPUExecutionProvider'])
        self.encoder = load('tone_encoder.onnx')
        self.converter = load('tone_converter.onnx')
        self.window = np.hanning(1025)[:-1].astype(np.float32)

    def features(self, samples):
        y = np.pad(samples, 384, mode='reflect')
        frames = np.lib.stride_tricks.sliding_window_view(y, 1024)[::256]
        fft = np.fft.rfft(frames * self.window, axis=1)
        return np.sqrt(fft.real**2 + fft.imag**2 + 1.e-6)[None].astype(np.float32)

    def embedding(self, spec):
        return self.encoder.run(None, {'spec_t':spec})[0]

    def reference(self, clip):
        """16 kHz source dialogue to an in-memory tone vector."""
        y = resample_poly(clip,441,320)
        y = y * (.90 / max(.05, float(np.max(np.abs(y)))))
        return self.embedding(self.features(y))

    def convert(self, samples, ref):
        if len(samples)<1024:
            return samples
        spec = self.features(samples)
        feed = {'spec':np.ascontiguousarray(spec.transpose(0,2,1)),
                'lengths':np.array([spec.shape[1]],dtype=np.int64),
                'source':self.embedding(spec), 'target':ref,
                'tau':np.array([.2],dtype=np.float32)}
        result = self.converter.run(None, feed)[0].ravel()
        peak = float(np.max(np.abs(result)))
        if not np.isfinite(peak) or peak<1.e-4:
            raise ValueError('No usable converted audio')
        return result*(.92/peak)
