import { anthropicProtocol } from './anthropic.ts'
import { chatProtocol } from './chat-completions.ts'
import { geminiProtocol } from './gemini.ts'
import { ollamaProtocol } from './ollama.ts'
import { responsesProtocol } from './responses.ts'
import { isResponses, type Piece, type ProtocolRequest } from './shared.ts'

export function protocol(r: ProtocolRequest): AsyncGenerator<Piece> {
  if (isResponses(r.profile)) return responsesProtocol(r)
  switch (r.profile.adapter) {
    case 'anthropic':
      return anthropicProtocol(r)
    case 'gemini':
      return geminiProtocol(r)
    case 'ollama':
      return ollamaProtocol(r)
    default:
      return chatProtocol(r)
  }
}
