class TranscriptSegment < ApplicationRecord
  belongs_to :call

  # The table only carries created_at, not updated_at.
  self.record_timestamps = false
end
