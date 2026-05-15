class AudioSession
  def initialize(client_ws)
    @client = client_ws
    @call = nil
    @assembly = nil
  end

  def on_open
    @call = Call.create!(started_at: Time.current, status: 'active')
    Rails.logger.info("[call #{@call.id}] opened")

    @assembly = AssemblyAiStream.new(
      call: @call,
      on_transcript: method(:on_transcript_segment),
      on_error: method(:on_assembly_error),
    )
    @assembly.start
  end

  def on_message(event)
    payload = binary_payload(event.data)
    return if payload.nil? || payload.empty?

    @assembly&.send_audio(payload)
  end

  def on_close(event)
    Rails.logger.info("[call #{@call&.id}] closed code=#{event.code} reason=#{event.reason.inspect}")
    @assembly&.stop
    @call&.mark_ended!
  rescue => e
    Rails.logger.error("[call #{@call&.id}] close error: #{e.class}: #{e.message}")
  end

  def on_error(event)
    Rails.logger.error("[call #{@call&.id}] socket error: #{event.message}")
  end

  private

  # faye-websocket gives us an Array of byte integers for binary frames.
  # Text/JSON frames arrive as a String — we don't expect any from the
  # extension in v1, so ignore.
  def binary_payload(data)
    return data if data.is_a?(Array)
    return data if data.is_a?(String) && data.encoding == Encoding::ASCII_8BIT
    nil
  end

  def on_transcript_segment(start_ms:, end_ms:, text:)
    TranscriptSegment.create!(
      call: @call,
      start_ms: start_ms,
      end_ms: end_ms,
      text: text,
    )
    Rails.logger.info("[call #{@call.id}] #{start_ms}-#{end_ms}ms: #{text}")

    # Mirror the segment back to the extension for any in-page UI later on.
    @client&.send({ type: 'transcript', start_ms:, end_ms:, text: }.to_json)
  rescue => e
    Rails.logger.error("[call #{@call&.id}] persist error: #{e.class}: #{e.message}")
  end

  def on_assembly_error(message)
    Rails.logger.error("[call #{@call&.id}] AssemblyAI: #{message}")
  end
end
