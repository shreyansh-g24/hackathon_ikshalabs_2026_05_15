require 'faye/websocket'

# Rack endpoint mounted at "/". Each WebSocket connection is one call.
# The extension sends binary PCM frames; we hand them to AudioSession which
# bridges to AssemblyAI and writes transcript segments to Postgres.
class AudioWebsocketEndpoint
  PING_INTERVAL = 30 # seconds

  def call(env)
    unless Faye::WebSocket.websocket?(env)
      return [
        400,
        { 'Content-Type' => 'text/plain' },
        ["This endpoint only accepts WebSocket upgrades.\n"],
      ]
    end

    ws = Faye::WebSocket.new(env, nil, ping: PING_INTERVAL)
    session = AudioSession.new(ws)

    ws.on(:open)    { |_event| session.on_open }
    ws.on(:message) { |event|  session.on_message(event) }
    ws.on(:close)   { |event|  session.on_close(event); ws = nil }
    ws.on(:error)   { |event|  session.on_error(event) }

    ws.rack_response
  end
end
