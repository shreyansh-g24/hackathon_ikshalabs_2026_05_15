Rails.application.routes.draw do
  # Health check.
  get '/up', to: ->(_env) { [200, { 'Content-Type' => 'text/plain' }, ['ok']] }

  # The Chrome extension connects here with a WebSocket upgrade. Any plain
  # HTTP request gets a 400 from the endpoint itself.
  mount AudioWebsocketEndpoint.new => '/'
end
