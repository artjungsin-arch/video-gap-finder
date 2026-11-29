/*
 * AI 음성 인식 작업자 (Web Worker, 모듈).
 * Whisper 모델을 브라우저 안에서 실행합니다. 소리는 이 컴퓨터 밖으로 나가지 않고,
 * 모델 파일만 처음 한 번 인터넷에서 내려받습니다(브라우저 캐시에 저장).
 */
import { pipeline, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.0.2';

env.allowLocalModels = false;

// 앞의 모델을 불러오지 못하면 다음 모델을 씁니다.
const MODELS = ['onnx-community/whisper-base', 'Xenova/whisper-base'];
let asr = null;
let modelName = null;

async function load() {
  if (asr) return asr;
  let lastErr = null;
  for (const name of MODELS) {
    try {
      asr = await pipeline('automatic-speech-recognition', name, {
        dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' },
        device: 'wasm',
        progress_callback: (p) => {
          if (p.status === 'progress') {
            self.postMessage({ type: 'download', file: p.file, loaded: p.loaded, total: p.total });
          }
        },
      });
      modelName = name;
      return asr;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('model load failed');
}

self.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === 'load') {
      await load();
      self.postMessage({ type: 'ready', model: modelName });
      return;
    }
    if (m.type === 'run') {
      const t = await load();
      const out = await t(m.audio, {
        language: 'korean',
        task: 'transcribe',
        return_timestamps: true,
        chunk_length_s: 30,
      });
      const chunks = (out.chunks || []).map((c) => ({ timestamp: c.timestamp, text: c.text }));
      self.postMessage({ type: 'result', id: m.id, text: out.text || '', chunks });
    }
  } catch (err) {
    self.postMessage({ type: 'error', id: m.id, message: String((err && err.message) || err) });
  }
};
