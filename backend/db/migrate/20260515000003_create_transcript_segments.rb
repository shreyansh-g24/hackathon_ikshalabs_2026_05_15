class CreateTranscriptSegments < ActiveRecord::Migration[7.2]
  def change
    create_table :transcript_segments do |t|
      t.references :call, type: :uuid, null: false,
                          foreign_key: true, index: false
      t.integer :start_ms, null: false
      t.integer :end_ms,   null: false
      t.text    :text,     null: false
      t.column  :created_at, :timestamptz, null: false,
                              default: -> { 'now()' }
    end

    add_index :transcript_segments, [:call_id, :start_ms]
  end
end
