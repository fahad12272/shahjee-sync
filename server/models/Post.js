import mongoose from "mongoose"

const postSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: [true, "Post title is required"],
      trim: true,
      maxlength: [100, "Title cannot be more than 100 characters"],
    },
    // Full caption jo user ne likhi (real X/IG posting isi text se hogi)
    caption: {
      type: String,
      default: "",
      maxlength: [2200, "Caption cannot be more than 2200 characters"],
    },
    image: {
      type: String,
      default:
        "https://images.unsplash.com/photo-1615494487949-f5f68968330e?crop=entropy&cs=tinysrgb&fit=crop&fm=jpg&q=80&w=160&h=160",
    },
    // Video URL (Cloudinary) — TikTok publish isi se hota hai.
    // Upload flow: browser → Cloudinary signed direct upload → yahan URL save.
    videoUrl: { type: String, default: "" },
    platforms: { type: [String], default: [] },
    date: { type: String, default: "" },
    time: { type: String, default: "" },
    status: {
      type: String,
      enum: ["Pending", "Published", "Partially Published", "Failed"],
      default: "Pending",
    },
    // ATOMIC CLAIM lock (Fix #3) — cron claim karta hai; 10 min purana lock
    // stale samjha jata hai (crashed run ka) taake post kabhi stuck na ho
    publishLock: { type: Boolean, default: false },
    publishLockAt: { type: Date, default: null },
    // Exact scheduled time (ISO) — scheduler isi se decide karta hai
    scheduledAt: { type: Date, default: null },
    // Kab actually publish hua
    publishedAt: { type: Date, default: null },
    // Per-platform publish results (cron fill karta hai)
    publishResults: [
      {
        platform: { type: String, default: "" },
        success: { type: Boolean, default: false },
        url: { type: String, default: "" },
        error: { type: String, default: "" },
        at: { type: Date, default: null },
      },
    ],
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
  },
  { timestamps: true },
)

export default mongoose.model("Post", postSchema)
