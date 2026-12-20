export type { HourlyWeather, ForecastDay, MinutelyPrecip, WeatherAlert, WeatherProvider } from './types';

import type { WeatherProvider, WeatherProviderOptions } from './types';
import { OpenWeatherMapProvider } from './openweathermap';
import { WeatherAPIProvider } from './weatherapi';
import { PirateWeatherProvider } from './pirateweather';
import { NOAAProvider } from './noaa';
import { OpenMeteoProvider } from './open-meteo';
import { YrProvider } from './yr';
import { SMHIProvider } from './smhi';
import { MetOfficeProvider } from './metoffice';
import { EnvCanadaProvider } from './envcanada';

export function createWeatherProvider(provider: string, apiKey?: string, options: WeatherProviderOptions = {}): WeatherProvider {
  switch (provider) {
    case 'openweathermap':
      return new OpenWeatherMapProvider(apiKey, options.language);
    case 'weatherapi':
      return new WeatherAPIProvider(apiKey, options.language);
    case 'pirateweather':
      return new PirateWeatherProvider(apiKey, options.language);
    case 'noaa':
      return new NOAAProvider();
    case 'open-meteo':
      return new OpenMeteoProvider();
    case 'yr':
      return new YrProvider();
    case 'smhi':
      return new SMHIProvider();
    case 'metoffice':
      return new MetOfficeProvider(apiKey);
    case 'envcanada':
      return new EnvCanadaProvider();
    default:
      throw new Error(`Unknown weather provider: ${provider}`);
  }
}
