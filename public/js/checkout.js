(function initRazorpayCheckout() {
    const form = document.getElementById("checkoutPaymentForm");
    if (!form) return;

    const payBtn = document.getElementById("razorpayPayBtn");
    const statusBanner = document.getElementById("checkoutStatusAlert");
    const statusText = document.getElementById("checkoutStatusMessage");
    const retryBtn = document.getElementById("checkoutRetryBtn");
    const btnDefaultHtml = payBtn ? payBtn.innerHTML : "";

    let currentBookingId = null;
    let paymentConfirmedOrVerifying = false;
    let paymentFailureRecorded = false;

    function showStatus(variant, message, showRetry) {
        if (!statusBanner || !statusText) return;
        statusBanner.className = `alert alert-${variant} rounded-4 d-flex align-items-start justify-content-between gap-3 mb-4`;
        statusText.textContent = message;
        if (retryBtn) {
            retryBtn.classList.toggle("d-none", !showRetry);
        }
        statusBanner.classList.remove("d-none");
    }

    function hideStatus() {
        if (!statusBanner) return;
        statusBanner.classList.add("d-none");
    }

    function setProcessing(isProcessing, label) {
        if (!payBtn) return;
        payBtn.disabled = isProcessing;
        if (isProcessing) {
            payBtn.innerHTML = `<span class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>${label}`;
        } else {
            payBtn.innerHTML = btnDefaultHtml;
        }
    }

    async function postJson(url, payload) {
        const res = await fetch(url, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Accept: "application/json",
            },
            body: JSON.stringify(payload),
        });
        let data = {};
        try {
            data = await res.json();
        } catch (_err) {
            data = {};
        }
        return { ok: res.ok, status: res.status, data };
    }

    async function startPaymentFlow() {
        hideStatus();
        paymentConfirmedOrVerifying = false;
        paymentFailureRecorded = false;

        if (!form.checkValidity()) {
            form.classList.add("was-validated");
            showStatus("warning", "Please enter your guest name, valid email address, and phone number before paying.", false);
            return;
        }

        if (typeof window.Razorpay !== "function") {
            showStatus(
                "danger",
                "Razorpay Checkout script failed to load. Check your internet connection or ad-blocker and click Retry.",
                true
            );
            return;
        }

        const payload = {
            listingId: form.dataset.listingId,
            checkIn: form.dataset.checkIn,
            checkOut: form.dataset.checkOut,
            guestCount: Number(form.dataset.guestCount),
            guestName: (document.getElementById("guestName")?.value || "").trim(),
            guestEmail: (document.getElementById("guestEmail")?.value || "").trim(),
            guestPhone: (document.getElementById("guestPhone")?.value || "").trim(),
            specialRequests: (document.getElementById("specialRequests")?.value || "").trim(),
        };

        setProcessing(true, "Creating secure Razorpay order...");

        try {
            const orderResp = await postJson("/payments/razorpay/create-order", payload);
            if (!orderResp.ok) {
                setProcessing(false);
                showStatus("danger", orderResp.data.error || "Unable to initiate Razorpay payment. Please try again.", true);
                return;
            }

            const orderData = orderResp.data;
            currentBookingId = orderData.bookingId;

            const options = {
                key: orderData.keyId,
                amount: orderData.amountPaise,
                currency: orderData.currency || "INR",
                name: "WanderLust",
                description: form.dataset.listingTitle
                    ? `Booking: ${form.dataset.listingTitle}`
                    : "WanderLust Stay Reservation",
                order_id: orderData.orderId,
                prefill: {
                    name: orderData.prefill?.name || payload.guestName,
                    email: orderData.prefill?.email || payload.guestEmail,
                    contact: orderData.prefill?.contact || payload.guestPhone,
                },
                theme: {
                    color: "#E31C5F",
                },
                modal: {
                    ondismiss: async () => {
                        if (paymentConfirmedOrVerifying || paymentFailureRecorded) return;
                        if (currentBookingId) {
                            await postJson("/payments/razorpay/cancel", { bookingId: currentBookingId });
                        }
                        setProcessing(false);
                        showStatus(
                            "warning",
                            "Payment was cancelled before completion. No charge was confirmed. You can retry whenever ready.",
                            true
                        );
                    },
                },
                handler: async (rzpResponse) => {
                    paymentConfirmedOrVerifying = true;
                    setProcessing(true, "Verifying payment signature...");

                    const verifyResp = await postJson("/payments/razorpay/verify", {
                        bookingId: currentBookingId,
                        razorpay_order_id: rzpResponse.razorpay_order_id,
                        razorpay_payment_id: rzpResponse.razorpay_payment_id,
                        razorpay_signature: rzpResponse.razorpay_signature,
                    });

                    if (verifyResp.ok && verifyResp.data.redirectUrl) {
                        window.location.href = verifyResp.data.redirectUrl;
                        return;
                    }

                    paymentConfirmedOrVerifying = false;
                    setProcessing(false);
                    showStatus(
                        "danger",
                        verifyResp.data.error || "Payment verification failed. Please contact support with your payment reference.",
                        true
                    );
                },
            };

            const rzp = new window.Razorpay(options);
            rzp.on("payment.failed", async (failEvent) => {
                if (paymentConfirmedOrVerifying) return;
                paymentFailureRecorded = true;
                const errInfo = failEvent?.error || {};
                const reason = errInfo.description || errInfo.reason || "Payment could not be completed.";
                if (currentBookingId) {
                    await postJson("/payments/razorpay/fail", {
                        bookingId: currentBookingId,
                        razorpay_order_id: errInfo.metadata?.order_id || orderData.orderId,
                        razorpay_payment_id: errInfo.metadata?.payment_id || null,
                        reason,
                    });
                }
                setProcessing(false);
                showStatus("danger", `Payment failed: ${reason}`, true);
            });

            setProcessing(true, "Waiting for Razorpay Checkout...");
            rzp.open();
        } catch (_err) {
            setProcessing(false);
            showStatus("danger", "Network error while contacting payment service. Please try again.", true);
        }
    }

    if (payBtn) {
        payBtn.addEventListener("click", startPaymentFlow);
    }
    if (retryBtn) {
        retryBtn.addEventListener("click", startPaymentFlow);
    }
})();
