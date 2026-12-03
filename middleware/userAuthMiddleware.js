const User = require("../model/userSchema");
const Category = require("../model/categorySchema");

let cachedNavCategories = null;
let cachedNavCategoriesAt = 0;
const NAV_CATEGORIES_TTL_MS = 30 * 1000;

async function getNavCategories() {
    const now = Date.now();
    if (cachedNavCategories && (now - cachedNavCategoriesAt) < NAV_CATEGORIES_TTL_MS) {
        return cachedNavCategories;
    }
    const cats = await Category.find({
        isDeleted: false,
        isListed: true
    })
        .select("name description")
        .sort({ createdAt: 1 })
        .lean();
    cachedNavCategories = cats;
    cachedNavCategoriesAt = now;
    return cats;
}

const checkBlockedStatus = async (req, res, next) => {
    try {

      res.locals.googleIdUser = null;

      if (req.method === "GET" && !req.xhr && !req.path.startsWith("/api/")) {
        res.locals.navCategories = await getNavCategories();
      }
      
      if(!req.session.user && !req.isAuthenticated()){
        res.locals.isLoggedIn = false
        return next();
      }

      let userId;

      if (req.isAuthenticated() && req.user) {
          // (e.g., Google OAuth)
          userId = req.user._id;
      } else if (req.session.user) {
          // User is authenticated via session
          userId = req.session.user;
      }

      if (!userId) {
        res.locals.isLoggedIn = false;
        return next();
      }

      const user = await User.findOne({_id: userId});

      if (!user) {
        res.locals.isLoggedIn = false;
        return next();
      }

      res.locals.userData = user;
      res.locals.isLoggedIn = true;
      res.locals.isUserBlocked = user.isBlocked;

      if (user.googleId) {
          res.locals.googleIdUser = user.googleId;
      }
      next();
      
    } catch (error) {

      console.error("Error in checkBlockedStatus middleware:", error);
      res.locals.isLoggedIn = false;
      res.locals.isUserBlocked = false;
      res.locals.googleIdUser = null;
      next();
    }
}
// middleware/authMiddleware.js
  
const checkUserLoggedIn = (req, res, next) => {
    if (!res.locals.isLoggedIn || !res.locals.userData) {
        if (req.xhr || req.headers['content-type'] === 'application/json') {
          return res.status(401).json({ success: false, message:"Session data is expired..." ,redirect: '/signin?showAlert=true' });
        }
        return res.redirect('/signin?showAlert=true');
    }

  if (res.locals.isUserBlocked) {
      console.log('User is blocked');
      if (req.method === 'GET') {
          return next();
      }
      if (req.xhr || req.headers['content-type'] === 'application/json') {
          return res.status(400).json({ success: false, message: 'User is blocked, cannot take actions..' });
      }
     
      return res.json({ success: false, message: 'User is blocked, cannot take actions' });
  }

  next();
};



const checkSignupSession = (req, res, next) => {
  if (!req.session.userData || !req.session.userOtp) {
      return res.status(400).json({
          success: false,
          message: "Session data missing. Please start signup process again.",
          redirectUrl: "/signup"
      });
  }
  next();
};

const restrictBlockedUsers = (req, res, next) => {
  if (res.locals.isUserBlocked) {
      return res.status(403).json({ message: "Account is blocked. Contact support." });
  }
  next();
};
  
  module.exports = { 
      checkBlockedStatus,
      checkSignupSession,
      restrictBlockedUsers,
      checkUserLoggedIn

  };