require 'json'

# Maintains the streaming WebSocket connection to AssemblyAI v3 for one call.
# Forwards binary PCM frames coming from the extension, and surfaces finalized
# turns back to the caller via the on_transcript callback.
class AssemblyAiStream
  URL = 'wss://streaming.assemblyai.com/v3/ws' \
        '?sample_rate=16000&format_turns=true&encoding=pcm_s16le'

  def initialize(call:, on_transcript:, on_error:)
    @call = call
    @on_transcript = on_transcript
    @on_error = on_error
    @ws = nil
    @open = false
    @pending = []
  end

  def start
    api_key = ENV['ASSEMBLYAI_API_KEY']
    if api_key.nil? || api_key.strip.empty?
      @on_error.call('ASSEMBLYAI_API_KEY not set; transcripts will not be produced.')
      return
    end

    @ws = Faye::WebSocket::Client.new(URL, nil, headers: { 'Authorization' => api_key })
    @ws.on(:open)    { |_event| handle_open }
    @ws.on(:message) { |event|  handle_message(event) }
    @ws.on(:close)   { |event|  handle_close(event) }
    @ws.on(:error)   { |event|  @on_error.call(event.message) }
  end

  # bytes: either a packed binary String (ASCII-8BIT) or an Array of byte ints.
  def send_audio(bytes)
    payload = bytes.is_a?(Array) ? bytes : bytes.bytes
    if @open
      @ws.send(payload)
    else
      @pending << payload
    end
  end

  def stop
    return unless @ws

    if @open
      begin
        @ws.send(JSON.generate({ type: 'Terminate' }))
      rescue StandardError
        # Best effort — the socket may already be closing.
      end
    end
    begin
      @ws.close
    rescue StandardError
    end
    @ws = nil
    @open = false
  end

  private

  def handle_open
    @open = true
    Rails.logger.info("[call #{@call.id}] AssemblyAI session opening")
    while (chunk = @pending.shift)
      @ws.send(chunk)
    end
  end

  def handle_message(event)
    msg = JSON.parse(event.data.to_s)
    case msg['type']
    when 'Begin'
      Rails.logger.info("[call #{@call.id}] AssemblyAI Begin id=#{msg['id']} expires_at=#{msg['expires_at']}")
    when 'Turn'
      handle_turn(msg)
    when 'Termination'
      Rails.logger.info(
        "[call #{@call.id}] AssemblyAI Termination " \
        "audio_processed=#{msg['audio_duration_seconds']}s",
      )
    end
  rescue JSON::ParserError => e
    @on_error.call("invalid JSON from AssemblyAI: #{e.message}")
  end

  def handle_turn(msg)
    # Skip partials per the doc: "Backend ignores partials, writes finals".
    return unless msg['end_of_turn']

    text = (msg['transcript'] || '').strip
    return if text.empty?

    words = msg['words'] || []
    start_ms = (words.first && words.first['start']) || 0
    end_ms   = (words.last  && words.last['end'])   || start_ms

    @on_transcript.call(
      start_ms: start_ms.to_i,
      end_ms:   end_ms.to_i,
      text:     text,
    )
  end

  def handle_close(event)
    @open = false
    Rails.logger.info(
      "[call #{@call.id}] AssemblyAI closed code=#{event.code} reason=#{event.reason.inspect}",
    )
  end
end
