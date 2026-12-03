function wantsJsonResponse(req) {
    if (req.xhr || req.path.startsWith("/api/") || req.is("application/json")) {
        return true;
    }
    return req.accepts(["html", "json"]) === "json";
}

function getSafeErrorDetails(err) {
    if (err?.name === "CastError") {
        return {
            statusCode: 404,
            message: "The requested item could not be found."
        };
    }

    const statusCode = err?.statusCode || err?.status || 500;
    const isProd = process.env.NODE_ENV === "production";
    const message =
        statusCode >= 500 && isProd
            ? "Something went wrong on our end. Please try again later."
            : err?.message || "Something went wrong!";

    return { statusCode, message };
}

const notFoundHandler = (req, res) => {
    res.setHeader("Cache-Control", "no-store");

    if (wantsJsonResponse(req)) {
        return res.status(404).json({
            success: false,
            message: "Route not found."
        });
    }

    if (req.originalUrl.startsWith("/admin")) {
        return res.status(404).render("admin/pageError", {
            statusCode: 404,
            errorMessage: "Admin page not found."
        });
    }

    return res.status(404).render("pageNotFound", {
        statusCode: 404,
        errorMessage: "The page you are looking for does not exist."
    });
};

const userErrorHandler = (err, req, res, next) => {
    if (res.headersSent) {
        return next(err);
    }

    console.error("Error:", err.stack || err.message);
    const { statusCode, message } = getSafeErrorDetails(err);

    res.setHeader("Cache-Control", "no-store");

    if (wantsJsonResponse(req)) {
        return res.status(statusCode).json({
            success: false,
            message
        });
    }

    return res.status(statusCode).render("pageNotFound", {
        errorMessage: message,
        statusCode
    });
};

const adminErrorHandler = (err, req, res, next) => {
    if (res.headersSent) {
        return next(err);
    }

    console.error("Admin Error:", err.stack || err.message);
    const { statusCode, message } = getSafeErrorDetails(err);

    res.setHeader("Cache-Control", "no-store");

    if (wantsJsonResponse(req)) {
        return res.status(statusCode).json({
            success: false,
            message
        });
    }

    return res.status(statusCode).render("admin/pageError", {
        statusCode,
        errorMessage: message
    });
};

module.exports = {
    notFoundHandler,
    userErrorHandler,
    adminErrorHandler
};
