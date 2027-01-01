import { convertToModelMessages, type ModelMessage, type UIMessage } from 'ai'

const isObject = (value: unknown) => typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * The saved chat as model messages. A tool call that was cut off keeps its
 * half-written input as a raw string (#479), and providers only accept an
 * object there, so it is sent back empty alongside its error result.
 */
export async function toModelHistory(messages: UIMessage[]): Promise<ModelMessage[]> {
  const modelMessages = await convertToModelMessages(messages)
  return modelMessages.map((message) =>
    message.role === 'assistant' && Array.isArray(message.content)
      ? {
          ...message,
          content: message.content.map((part) =>
            part.type === 'tool-call' && !isObject(part.input) ? { ...part, input: {} } : part,
          ),
        }
      : message,
  )
}
