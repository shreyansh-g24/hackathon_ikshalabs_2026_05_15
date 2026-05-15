require_relative 'boot'

require 'rails'
require 'active_model/railtie'
require 'active_record/railtie'
require 'action_controller/railtie'

Bundler.require(*Rails.groups)

module IvfCallAssist
  class Application < Rails::Application
    config.load_defaults 7.2

    config.api_only = true
    config.autoload_lib(ignore: %w[assets tasks])

    # Faye::WebSocket runs its own EventMachine reactor in a thread. Puma's
    # rack-hijack handles the actual socket lifecycle.
    config.eager_load = false
  end
end
