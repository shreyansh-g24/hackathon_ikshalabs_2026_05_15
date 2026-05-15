class Call < ApplicationRecord
  has_many :transcript_segments, dependent: :destroy

  enum :status, { active: 'active', ended: 'ended' }, suffix: true

  def mark_ended!
    update!(status: 'ended', ended_at: Time.current)
  end
end
