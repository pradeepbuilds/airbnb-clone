// WanderLust Client Script

document.addEventListener("DOMContentLoaded", () => {
  "use strict";

  // 1. Form Validation (Bootstrap 5)
  const forms = document.querySelectorAll(".needs-validation");
  Array.from(forms).forEach((form) => {
    form.addEventListener(
      "submit",
      (event) => {
        if (!form.checkValidity()) {
          event.preventDefault();
          event.stopPropagation();
        }
        form.classList.add("was-validated");
      },
      false
    );
  });

  // 2. Tax Switcher (Index Page)
  const taxSwitch = document.getElementById("taxSwitch");
  if (taxSwitch) {
    taxSwitch.addEventListener("change", () => {
      const taxInfos = document.querySelectorAll(".tax-info");
      taxInfos.forEach((info) => {
        info.style.display = taxSwitch.checked ? "inline" : "none";
      });
    });
  }

  // 3. Multi-Currency Converter Switcher
  const CURRENCY_RATES = {
    INR: { symbol: "₹", rate: 1 },
    USD: { symbol: "$", rate: 0.012 },
    EUR: { symbol: "€", rate: 0.011 },
    GBP: { symbol: "£", rate: 0.0095 },
  };

  const currencyItems = document.querySelectorAll(".currency-item");
  currencyItems.forEach((item) => {
    item.addEventListener("click", (e) => {
      e.preventDefault();
      const targetCurrency = item.dataset.currency;
      const currBadge = document.getElementById("currCurrency");
      if (currBadge) currBadge.innerText = targetCurrency;

      const rateInfo = CURRENCY_RATES[targetCurrency] || CURRENCY_RATES.INR;

      // Update all base prices on page
      document.querySelectorAll(".base-price").forEach((priceEl) => {
        const inrBase = Number(priceEl.dataset.base);
        if (!isNaN(inrBase)) {
          const converted = Math.round(inrBase * rateInfo.rate);
          priceEl.innerText = `${rateInfo.symbol} ${converted.toLocaleString()}`;
        }
      });
    });
  });

  // 4. Interactive All-Listings Map Toggle (Index Page)
  const toggleMapBtn = document.getElementById("toggleMapBtn");
  const listingsMapContainer = document.getElementById("listingsMapContainer");
  const mapBtnText = document.getElementById("mapBtnText");
  let globalLeafletMap = null;

  if (toggleMapBtn && listingsMapContainer) {
    toggleMapBtn.addEventListener("click", () => {
      const isHidden = listingsMapContainer.style.display === "none";
      if (isHidden) {
        listingsMapContainer.style.display = "block";
        mapBtnText.innerText = "Show List";
        toggleMapBtn.classList.replace("btn-dark", "btn-secondary");

        // Initialize map if not yet initialized
        if (!globalLeafletMap && window.listingsMapData && window.listingsMapData.length > 0) {
          globalLeafletMap = L.map("allListingsMap").setView([20.5937, 78.9629], 4);
          L.tileLayer("https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png", {
            subdomains: "abcd",
            maxZoom: 19,
            attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
          }).addTo(globalLeafletMap);

          const bounds = [];
          window.listingsMapData.forEach((item) => {
            if (item.coordinates && item.coordinates[0]) {
              const marker = L.marker([item.coordinates[0], item.coordinates[1]]).addTo(globalLeafletMap);
              marker.bindPopup(`
                <div style="width: 180px;">
                  <img src="${item.imageUrl}" style="width:100%; height:90px; object-fit:cover; border-radius:8px;" alt="thumb">
                  <div style="font-weight:bold; margin-top:4px;">${item.title}</div>
                  <div style="color:#717171; font-size:11px;">${item.location}</div>
                  <div style="font-weight:bold; color:#ff385c; margin-top:2px;">₹ ${Number(item.price).toLocaleString()} / night</div>
                  <a href="/listings/${item.id}" style="color:#222; text-decoration:underline; font-size:11px; display:inline-block; margin-top:4px;">View Space →</a>
                </div>
              `);
              bounds.push([item.coordinates[0], item.coordinates[1]]);
            }
          });

          if (bounds.length > 0) {
            globalLeafletMap.fitBounds(bounds, { padding: [40, 40] });
          }
        } else if (globalLeafletMap) {
          globalLeafletMap.invalidateSize();
        }
      } else {
        listingsMapContainer.style.display = "none";
        mapBtnText.innerText = "Show Map";
        toggleMapBtn.classList.replace("btn-secondary", "btn-dark");
      }
    });
  }

  // 5. Single Listing Leaflet Map (Show Page)
  const singleMapEl = document.getElementById("singleListingMap");
  if (singleMapEl && window.listingCoords) {
    const lat = window.listingCoords[0] || 28.6139;
    const lng = window.listingCoords[1] || 77.2090;

    const singleMap = L.map("singleListingMap").setView([lat, lng], 13);
    L.tileLayer("https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png", {
      subdomains: "abcd",
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
    }).addTo(singleMap);

    const marker = L.marker([lat, lng]).addTo(singleMap);
    marker.bindPopup("<b>Exact Location</b><br>Provided after booking confirmation.").openPopup();
  }

  // 6. Reservation Card Dynamic Night & Total Calculation (Show Page)
  const resCheckIn = document.getElementById("resCheckIn");
  const resCheckOut = document.getElementById("resCheckOut");

  if (resCheckIn && resCheckOut && window.listingPrice) {
    // Set default checkIn to tomorrow and checkOut to 4 days later
    const today = new Date();
    const tomorrow = new Date(today);
    tomorrow.setDate(today.getDate() + 1);
    const future = new Date(today);
    future.setDate(today.getDate() + 4);

    resCheckIn.min = tomorrow.toISOString().split("T")[0];
    resCheckIn.value = tomorrow.toISOString().split("T")[0];
    resCheckOut.min = tomorrow.toISOString().split("T")[0];
    resCheckOut.value = future.toISOString().split("T")[0];

    function calculateBookingTotal() {
      const start = new Date(resCheckIn.value);
      const end = new Date(resCheckOut.value);

      if (start && end && end > start) {
        const diffDays = Math.ceil((end - start) / (1000 * 60 * 60 * 24));
        const base = window.listingPrice * diffDays;
        const total = base + (window.cleaningFee || 500) + (window.serviceFee || 300);

        const baseCalcText = document.getElementById("baseCalculationText");
        const baseCalcTotal = document.getElementById("baseCalculationTotal");
        const grandTotal = document.getElementById("calculatedGrandTotal");

        if (baseCalcText) baseCalcText.innerText = `₹ ${window.listingPrice.toLocaleString("en-IN")} x ${diffDays} nights`;
        if (baseCalcTotal) baseCalcTotal.innerText = `₹ ${base.toLocaleString("en-IN")}`;
        if (grandTotal) grandTotal.innerText = `₹ ${total.toLocaleString("en-IN")}`;
      }
    }

    resCheckIn.addEventListener("change", () => {
      resCheckOut.min = resCheckIn.value;
      calculateBookingTotal();
    });

    resCheckOut.addEventListener("change", calculateBookingTotal);
  }
});