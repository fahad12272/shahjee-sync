import jwt from "jsonwebtoken"
import User from "../models/User.js"

const protect = async (req, res, next) => {
  try {
    let token = null

    const authHeader = req.headers.authorization
    if (authHeader && authHeader.startsWith("Bearer ")) {
      token = authHeader.split(" ")[1]
    }

    if (!token) {
      return res.status(401).json({
        success: false,
        error: "Access denied — please login first",
      })
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET)
    const user = await User.findById(decoded.userId).select("-password")

    if (!user) {
      return res.status(401).json({
        success: false,
        error: "User no longer exists",
      })
    }

    // SESSION REVOKE (Fix #4): password reset/change ke baad tokenVersion
    // barh jata hai — purane tokens (purani devices) yahan pakre jate hain.
    // Purane tokens mein tokenVersion nahi hota tha => ?? 0 => match => OK.
    if ((decoded.tokenVersion ?? 0) !== (user.tokenVersion ?? 0)) {
      return res.status(401).json({
        success: false,
        error:
          "Session expired — password change ho gaya, dobara login karein",
      })
    }

    req.user = user
    next()
  } catch (error) {
    console.error("❌ AUTH ERROR:", error.message)
    res.status(401).json({
      success: false,
      error: "Invalid or expired token — login again",
    })
  }
}

export { protect }
