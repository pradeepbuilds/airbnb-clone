// utils/geocoder.js
// Provides reliable geographic coordinates for listings (Leaflet / OpenStreetMap integration)

const CITY_COORDINATES = {
    "malibu": [34.0259, -118.7798],
    "new york city": [40.7128, -74.0060],
    "new york": [40.7128, -74.0060],
    "aspen": [39.1911, -106.8175],
    "florence": [43.7696, 11.2558],
    "cancun": [21.1619, -86.8515],
    "goa": [15.2993, 74.1240],
    "mumbai": [19.0760, 72.8777],
    "delhi": [28.6139, 77.2090],
    "bangalore": [12.9716, 77.5946],
    "jaipur": [26.9124, 75.7873],
    "manali": [32.2432, 77.1892],
    "bali": [-8.4095, 115.1889],
    "tokyo": [35.6762, 139.6503],
    "kyoto": [35.0116, 135.7681],
    "london": [51.5074, -0.1278],
    "paris": [48.8566, 2.3522],
    "rome": [41.9028, 12.4964],
    "amsterdam": [52.3676, 4.9041],
    "barcelona": [41.3851, 2.1734],
    "dubai": [25.2048, 55.2708],
    "sydney": [-33.8688, 151.2093],
    "cape town": [-33.9249, 18.4241],
    "santorini": [36.3932, 25.4615],
    "swiss alps": [46.5584, 8.5577],
    "switzerland": [46.8182, 8.2275],
    "lake tahoe": [39.0968, -120.0324],
    "banff": [51.1784, -115.5708],
    "los angeles": [34.0522, -118.2437],
    "san francisco": [37.7749, -122.4194]
};

function getCoordinates(location, country = "") {
    if (!location) return [28.6139, 77.2090];
    const key = location.toLowerCase().trim();
    for (const [city, coords] of Object.entries(CITY_COORDINATES)) {
        if (key.includes(city) || city.includes(key)) {
            return coords;
        }
    }
    const countryKey = (country || "").toLowerCase().trim();
    for (const [city, coords] of Object.entries(CITY_COORDINATES)) {
        if (countryKey.includes(city) || city.includes(countryKey)) {
            return coords;
        }
    }
    // Deterministic pseudo-random coordinates around popular global travel regions
    let hash = 0;
    const combined = `${location}-${country}`;
    for (let i = 0; i < combined.length; i++) {
        hash = (hash << 5) - hash + combined.charCodeAt(i);
        hash |= 0;
    }
    const lat = 10 + (Math.abs(hash) % 45);
    const lng = 20 + (Math.abs(hash * 3) % 90);
    return [lat, lng];
}

module.exports = { getCoordinates, CITY_COORDINATES };
