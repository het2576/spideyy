// Runs the Kokoro model in its own process so synthesis never blocks the app.
// Protocol: one JSON object per line on stdin {id, text, voice}; one per line on stdout
// {ready: true} once the model is loaded, then {id, wav: base64} or {id, error}.
// Argument 2 is the folder where the model is cached; the first run downloads about 90 MB into it.
import { Buffer } from 'node:buffer'
import process from 'node:process'
import { createInterface } from 'node:readline'

const [, , cacheDir] = process.argv
const send = (message) => process.stdout.write(JSON.stringify(message) + '\n')

try {
  const { KokoroTTS } = await import('kokoro-js')
  const { env } = await import('@huggingface/transformers')
  if (cacheDir) env.cacheDir = cacheDir
  const tts = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', { dtype: 'q8', device: 'cpu' })
  send({ ready: true })

  // One request at a time: the model is not reentrant.
  let chain = Promise.resolve()
  createInterface({ input: process.stdin }).on('line', (line) => {
    chain = chain.then(async () => {
      let request
      try {
        request = JSON.parse(line)
        const audio = await tts.generate(request.text, { voice: request.voice })
        send({ id: request.id, wav: Buffer.from(audio.toWav()).toString('base64') })
      } catch (error) {
        send({ id: request?.id ?? 0, error: error instanceof Error ? error.message : String(error) })
      }
    })
  })
} catch (error) {
  send({ fatal: error instanceof Error ? error.message : String(error) })
  process.exit(1)
}
