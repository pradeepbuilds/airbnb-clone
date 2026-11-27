// WanderLust Client Script

document.addEventListener("DOMContentLoaded", () => {
  "use strict";

  // 0. Shared Travel Background Video (Performance, Mobile & Reduced-Motion Fallbacks)
  const travelBgWrappers = document.querySelectorAll(".travel-video-bg-wrapper");
  if (travelBgWrappers.length > 0) {
    const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    const mobileQuery = window.matchMedia("(max-width: 767.98px)");
    const saveData = Boolean(navigator.connection && navigator.connection.saveData);

    const syncVideoState = () => {
      const useStaticFallback = reducedMotionQuery.matches || mobileQuery.matches || saveData;
      travelBgWrappers.forEach((wrapper) => {
        const video = wrapper.querySelector(".travel-bg-video");
        if (!video) return;

        if (useStaticFallback) {
          wrapper.classList.add("travel-video-fallback");
          if (!video.paused) video.pause();
        } else if (!wrapper.dataset.videoFailed) {
          wrapper.classList.remove("travel-video-fallback");
          const playPromise = video.play();
          if (playPromise && typeof playPromise.catch === "function") {
            playPromise.catch(() => {
              wrapper.classList.add("travel-video-fallback");
            });
          }
        }
      });
    };

    travelBgWrappers.forEach((wrapper) => {
      const video = wrapper.querySelector(".travel-bg-video");
      if (!video) return;
      video.addEventListener("error", () => {
        wrapper.dataset.videoFailed = "true";
        wrapper.classList.add("travel-video-fallback");
      });
      const source = video.querySelector("source");
      if (source) {
        source.addEventListener("error", () => {
          wrapper.dataset.videoFailed = "true";
          wrapper.classList.add("travel-video-fallback");
        });
      }
    });

    syncVideoState();
    reducedMotionQuery.addEventListener("change", syncVideoState);
    mobileQuery.addEventListener("change", syncVideoState);
  }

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

  // 4. Reservation Card Dynamic Night & Total Calculation (Show Page)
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

  // 7. Profile Avatar Client-Side Validation & Instant Preview
  const avatarFileInput = document.getElementById("avatarFileInput");
  const avatarClientError = document.getElementById("avatarClientError");
  const profileAvatarPreviewWrap = document.getElementById("profileAvatarPreviewWrap");
  const avatarUploadForm = document.getElementById("avatarUploadForm");

  if (avatarFileInput && avatarUploadForm) {
    const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp"];
    const MAX_AVATAR_BYTES = 5 * 1024 * 1024;

    avatarFileInput.addEventListener("change", () => {
      if (avatarClientError) {
        avatarClientError.classList.add("d-none");
        avatarClientError.textContent = "";
      }
      const file = avatarFileInput.files && avatarFileInput.files[0];
      if (!file) return;

      if (!ALLOWED_TYPES.includes(file.type)) {
        if (avatarClientError) {
          avatarClientError.textContent = "Unsupported image format. Please choose a JPG, PNG, or WebP file.";
          avatarClientError.classList.remove("d-none");
        }
        avatarFileInput.value = "";
        return;
      }

      if (file.size > MAX_AVATAR_BYTES) {
        if (avatarClientError) {
          avatarClientError.textContent = "Image exceeds maximum allowed size of 5 MB.";
          avatarClientError.classList.remove("d-none");
        }
        avatarFileInput.value = "";
        return;
      }

      if (profileAvatarPreviewWrap) {
        const reader = new FileReader();
        reader.onload = (ev) => {
          const previewImg = document.createElement("img");
          previewImg.src = String(ev.target.result || "");
          previewImg.alt = "Preview";
          previewImg.className = "rounded-circle border object-fit-cover";
          previewImg.style.width = "88px";
          previewImg.style.height = "88px";
          profileAvatarPreviewWrap.replaceChildren(previewImg);
        };
        reader.readAsDataURL(file);
      }
    });
  }
});