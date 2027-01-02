Pod::Spec.new do |s|
  s.name = 'ThisPhone'
  s.version = '1.0.0'
  s.summary = 'What only the system of the phone can do for Vecdo'
  s.license = 'AGPL-3.0-only'
  s.author = 'Vecdo'
  s.homepage = 'https://github.com/myatminlu/vecdo'
  s.platforms = { :ios => '16.4' }
  s.swift_version = '5.9'
  s.source = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.dependency 'ExpoUI'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files = '**/*.swift'
end
