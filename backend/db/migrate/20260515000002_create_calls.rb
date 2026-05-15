class CreateCalls < ActiveRecord::Migration[7.2]
  def change
    create_table :calls, id: :uuid, default: -> { 'gen_random_uuid()' } do |t|
      t.column :started_at, :timestamptz, null: false
      t.column :ended_at,   :timestamptz
      t.string :status,     null: false, default: 'active'
    end
  end
end
