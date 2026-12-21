# DubAhead

Watch a video with a Hindi or English dub generated on your computer. DubAhead lets the source play a few seconds ahead, then plays the delayed picture and the new dialogue together. The extra time lets a CPU prepare the next lines while you watch.

This is an experimental desktop prototype. Development is paused and contributions are welcome. The most useful next step is to measure how well the audio stays in sync on different computers.

## Run it on Windows

Use 64-bit Python 3.11, curl and desktop Chrome. The prototype was tested with Python 3.11.9 on Windows. No GPU or paid API key is required. Setup needs internet access and downloads about 712 MB of models, configuration and sample video in addition to the Python packages.

From PowerShell in the cloned repository, run the following commands.

```powershell
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe fetch_assets.py
.\.venv\Scripts\python.exe app.py --open
```

Open [the local player](http://127.0.0.1:48761/) in Chrome. On subsequent runs you can double-click **Start DubAhead.cmd**. Press **Ctrl+C** in the server window to quit.

The setup script checks SHA-256 hashes against [assets.json](assets.json) and skips verified files when you run it again. By default it writes to `data/`. Set `DUBAHEAD_DATA` to the same directory for both setup and playback if you want to keep the downloads elsewhere.

## Try a dub

1. Select **Hindi**, leave **Starting buffer** at 15 seconds and click **NASA sample**. The English source should play with Hindi narration after the first chunks are ready. Use **Local video** to try your own clip.
2. For a browser test, start a video you have permission to process in another Chrome tab. Click **Share YouTube tab** in DubAhead, select only that tab and enable **Also share tab audio**. Leave the source playing and watch in DubAhead. Click **Stop session** before changing the source tab.
3. Try a 30 or 60 second buffer if playback keeps waiting for the next chunk. **Voice timing** adjusts a consistent offset. Move the slider left if the voice arrives late. **Original sound** mixes back in the entire soundtrack, including the original speech.

The shared-tab flow still needs end-to-end testing across browsers and devices. Protected streams may provide a blank picture or silence. DubAhead relies on browser capture permissions.

## How it works

- [player.js](player.js) captures video and sends short 16 kHz audio chunks to the [local server](app.py) on 127.0.0.1. Video stays in the browser. The app keeps speaker references in memory and clears them on stop or after inactivity.
- [engine.py](engine.py) detects the source language with multilingual Whisper. It uses English as an intermediate language when needed, translates English to Hindi with Argos and synthesizes timed lines with Piper. Two speaker references select between the two voices for each language.
- [sound.py](sound.py) adjusts speech tempo to fit the dialogue window. [timeline.js](timeline.js) schedules the new audio against the delayed video's playback position and reschedules it after a pause or stall.

**Match original voices · beta** estimates the vocal tone of up to two speakers with OpenVoice. Only use this mode with permission from the speakers. It starts with at least 30 seconds of buffer. Short or noisy clips can fall back to standard voices. The system cannot reproduce an exact performance, change lip movements or isolate music from dialogue. Speaker switches and translations can be wrong, particularly when people talk over each other.

## Contribute

Open an [issue](https://github.com/Drazer619/DubAhead/issues) or a pull request. Useful starting points include testing tab audio capture, improving speaker changes over music and reducing rushed translations. For timing reports, include the browser, CPU, buffer setting, language pair, and a timestamp from a shareable example. Keep private recordings, speaker references and model weights out of reports and commits.

The Python smoke test synthesizes its own input and checks both output languages and audio durations. The optional playback test runs in Node.js with a simulated clock and requires no npm packages.

```powershell
.\.venv\Scripts\python.exe tests\smoke.py
node tests/timeline.cjs
```

## Credits and usage terms

Model weights and the sample video are downloaded from their original hosts and are excluded from Git. Review each project's terms for your intended use.

- [Whisper base via faster-whisper](https://huggingface.co/Systran/faster-whisper-base) and [Argos English to Hindi](https://github.com/argosopentech/argospm-index)
- [3D-Speaker via sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx/releases/tag/speaker-recongition-models)
- [Piper Hindi voices](https://huggingface.co/rhasspy/piper-voices/tree/main/hi/hi_IN) and [English voices](https://huggingface.co/rhasspy/piper-voices/tree/main/en/en_US). The Pratham, Priyamvada and Ryan model cards list noncommercial dataset terms. See the downloaded `.card` files under `data/models/` for details, including Lessac's separate terms.
- [OpenVoice V2](https://github.com/myshell-ai/OpenVoice) and [Miyauel's ONNX export](https://huggingface.co/Miyauel/openvoice-v2-onnx)
- NASA's [We Are Going](https://images-assets.nasa.gov/video/NHQ_2019_0514_WeAreGoing/collection.json) (2019). DubAhead generates the translated narration locally. No NASA endorsement is implied.
