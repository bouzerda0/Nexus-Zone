 
import { useEffect, useState } from "react";
import { 
  MapPin, 
  Wind, 
  Sun, 
  CloudSun, 
  Cloud, 
  CloudRain, 
  CloudSnow, 
  CloudLightning,
  Loader2
} from "lucide-react";
import { format } from "date-fns";

interface WeatherData {
  temperature: number;
  weatherCode: number;
  windSpeed: number;
}

const getWeatherDetails = (code: number) => {
  if (code === 0 || code === 1) return { text: "Clear Sky", icon: Sun, color: "text-amber-500 dark:text-amber-400", glow: "bg-amber-500/20" };
  if (code === 2) return { text: "Partly Cloudy", icon: CloudSun, color: "text-amber-400 dark:text-amber-200", glow: "bg-amber-500/10" };
  if (code === 3 || code === 45 || code === 48) return { text: "Cloudy", icon: Cloud, color: "text-slate-500 dark:text-slate-300", glow: "bg-slate-500/20" };
  if (code >= 51 && code <= 67) return { text: "Rain", icon: CloudRain, color: "text-blue-500 dark:text-blue-400", glow: "bg-blue-500/20" };
  if (code >= 71 && code <= 86) return { text: "Snow", icon: CloudSnow, color: "text-blue-300 dark:text-blue-200", glow: "bg-blue-400/20" };
  if (code >= 95 && code <= 99) return { text: "Thunderstorm", icon: CloudLightning, color: "text-purple-500 dark:text-purple-400", glow: "bg-purple-500/20" };
  
  return { text: "Unknown", icon: Cloud, color: "text-slate-500 dark:text-slate-300", glow: "bg-slate-500/20" };
};

const WEATHER_CACHE_TTL_MS = 5 * 60_000;
let weatherMemoryCache: { data: WeatherData; expiresAt: number } | null = null;
let weatherInFlight: Promise<WeatherData> | null = null;

async function fetchWeatherOnce(): Promise<WeatherData> {
  if (weatherMemoryCache && weatherMemoryCache.expiresAt > Date.now()) {
    return weatherMemoryCache.data;
  }
  if (weatherInFlight) {
    return weatherInFlight;
  }
  weatherInFlight = (async () => {
    try {
      const response = await fetch(
        "https://api.open-meteo.com/v1/forecast?latitude=34.6814&longitude=-1.9086&current=temperature_2m,weather_code,wind_speed_10m&timezone=auto"
      );
      if (!response.ok) throw new Error("Failed to fetch");
      const json = await response.json();
      const next: WeatherData = {
        temperature: json.current.temperature_2m,
        weatherCode: json.current.weather_code,
        windSpeed: json.current.wind_speed_10m,
      };
      weatherMemoryCache = { data: next, expiresAt: Date.now() + WEATHER_CACHE_TTL_MS };
      return next;
    } finally {
      weatherInFlight = null;
    }
  })();
  return weatherInFlight;
}

export function WeatherWidget() {
  const [data, setData] = useState<WeatherData | null>(() => {
    if (weatherMemoryCache && weatherMemoryCache.expiresAt > Date.now()) {
      return weatherMemoryCache.data;
    }
    return null;
  });
  const [loading, setLoading] = useState(() => !data);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (weatherMemoryCache && weatherMemoryCache.expiresAt > Date.now()) {
      setData(weatherMemoryCache.data);
      setLoading(false);
      return () => {
        cancelled = true;
      };
    }

    const loadWeather = async () => {
      try {
        const next = await fetchWeatherOnce();
        if (!cancelled) {
          setData(next);
        }
      } catch {
        if (!cancelled) {
          setError(true);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void loadWeather();
    return () => {
      cancelled = true;
    };
  }, []);

  if (loading) {
    return (
      <div className="glass-card p-6 relative overflow-hidden flex items-center justify-center min-h-[160px]">
        <Loader2 className="w-8 h-8 animate-spin text-slate-400" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="glass-card p-6 relative overflow-hidden min-h-[160px] flex flex-col items-center justify-center">
        <p className="text-sm text-slate-500 dark:text-gray-400 text-center">Unable to load weather</p>
      </div>
    );
  }

  const details = getWeatherDetails(data.weatherCode);
  const WeatherIcon = details.icon;

  return (
    <div className="glass-card p-6 relative overflow-hidden hover:border-slate-300 dark:hover:border-white/20 transition-all duration-300 group">
      {/* Background Glow */}
      <div className={`absolute -top-10 -right-10 w-32 h-32 rounded-full blur-[40px] pointer-events-none transition-colors duration-1000 ${details.glow}`} />

      {/* Top Section */}
      <div className="flex items-center justify-between mb-4 relative z-10">
        <div className="flex items-center gap-1.5 text-slate-700 dark:text-slate-200 font-medium">
          <MapPin size={16} className="text-red-500 dark:text-red-400" />
          <span>Oujda</span>
        </div>
        <div className="text-sm text-slate-500 dark:text-slate-400">
          {format(new Date(), "EEE, MMM d")}
        </div>
      </div>

      {/* Center Section (The Weather) */}
      <div className="flex items-center justify-between mt-2 mb-6 relative z-10">
        <div className="text-5xl font-bold text-slate-800 dark:text-white tracking-tighter">
          {Math.round(data.temperature)}°
        </div>
        <WeatherIcon className={`w-14 h-14 ${details.color} group-hover:scale-110 transition-transform duration-500`} strokeWidth={1.5} />
      </div>

      {/* Bottom Section */}
      <div className="flex items-center justify-between mt-auto relative z-10 pt-2 border-t border-slate-200 dark:border-white/5">
        <div className="text-sm text-slate-600 dark:text-gray-400 font-medium">
          {details.text}
        </div>
        <div className="flex items-center gap-1.5 text-sm text-slate-500 dark:text-gray-400">
          <Wind size={14} className="text-slate-400 dark:text-slate-500" />
          <span>{data.windSpeed} km/h</span>
        </div>
      </div>
    </div>
  );
}
