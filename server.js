// server.js
// Node v14+ (ESM). Make sure package.json has: { "type": "module" }
import express from "express";
import mysql from "mysql2";
import cors from "cors";
import bcrypt from "bcryptjs";
import multer from "multer";
import { v2 as cloudinary } from "cloudinary";
import fs from "fs";
import path from "path";


const app = express();

// Basic middleware
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// ========== MySQL Connection ==========
const db = mysql.createConnection({
  host: "localhost",
  user: "root",
  password:  "",
  database: "student_wallet",
});

db.connect((err) => {
  if (err) {
    console.error("❌ MySQL connection error:", err);
  } else {
    console.log("✅ Connected to MySQL:", db.config.database);
  }
});

// ========== Cloudinary config ==========
cloudinary.config({
  cloud_name: "dhaams4mk",
  api_key:  "766379836876998",
  api_secret: "KP1LbNC2hZu4MXZSTl_Oep_NrG8",
});

// ========== Multer setup (local temp folder) ==========
const uploadDir = path.join(process.cwd(), "uploads");
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir);

const upload = multer({
  dest: uploadDir,
  limits: { fileSize: 6 * 1024 * 1024 }, // 6 MB max
  fileFilter: (req, file, cb) => {
    if (!file.mimetype.startsWith("image/")) {
      return cb(new Error("Only image files are allowed!"), false);
    }
    cb(null, true);
  },
});

// Helper to upload file to Cloudinary and remove local copy
async function uploadToCloudinary(localPath, folder = "student_wallet") {
  try {
    const result = await cloudinary.uploader.upload(localPath, {
      folder,
      use_filename: true,
      unique_filename: true,
      resource_type: "image",
    });
    // remove local file
    try {
      fs.unlinkSync(localPath);
    } catch (e) {
      console.warn("Could not delete temp file:", localPath, e.message);
    }
    return result.secure_url || result.url;
  } catch (err) {
    // try to remove local file even if upload failed
    try { fs.unlinkSync(localPath); } catch (e) {}
    throw err;
  }
}

// ========== Register endpoint (multipart/form-data) ==========
app.post(
  "/register",
  upload.fields([
    { name: "profile_image", maxCount: 1 },
    { name: "aadhar_image", maxCount: 1 },
    { name: "signature_image", maxCount: 1 },
  ]),
  async (req, res) => {
    try {
      // Collect fields
      const {
        full_name,
        mobile_no,
        email,
        dob,
        age,
        pincode,
        city,
        full_address,
        password,
      } = req.body;

      // Basic validation
      if (
        !full_name ||
        !mobile_no ||
        !email ||
        !dob ||
        !pincode ||
        !city ||
        !full_address ||
        !password
      ) {
        return res.status(400).json({ success: false, message: "All fields are required." });
      }

      // check if user exists
      const [existing] = await db.promise().query(
        "SELECT id FROM users WHERE email = ? OR mobile_no = ? LIMIT 1",
        [email, mobile_no]
      );
      if (existing.length > 0) {
        return res.json({ success: false, message: "Email or mobile already registered." });
      }

      // Upload images to Cloudinary (if provided)
      let profileUrl = null;
      let aadharUrl = null;
      let signatureUrl = null;

      if (req.files?.profile_image?.[0]) {
        profileUrl = await uploadToCloudinary(req.files.profile_image[0].path);
      }
      if (req.files?.aadhar_image?.[0]) {
        aadharUrl = await uploadToCloudinary(req.files.aadhar_image[0].path);
      }
      if (req.files?.signature_image?.[0]) {
        signatureUrl = await uploadToCloudinary(req.files.signature_image[0].path);
      }

      // Hash password
      const hashedPassword = await bcrypt.hash(password, 10);

      // Insert user
      const insertSql = `INSERT INTO users
        (full_name, mobile_no, email, dob, age, pincode, city, full_address, password, accbal, profile_image, aadhar_image, signature_image)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`;

      const params = [
        full_name,
        mobile_no,
        email,
        dob,
        age || null,
        pincode,
        city,
        full_address,
        hashedPassword,
        profileUrl,
        aadharUrl,
        signatureUrl,
      ];

      const [result] = await db.promise().execute(insertSql, params);

      // Fetch back inserted user basic info
      const [userRows] = await db.promise().query("SELECT id, full_name, email, profile_image, aadhar_image, signature_image FROM users WHERE id = ?", [result.insertId]);

      return res.json({ success: true, message: "Registration successful!", user: userRows[0] || null });
    } catch (err) {
      console.error("Register error:", err);
      // handle multer/file errors
      if (err instanceof multer.MulterError) {
        return res.status(400).json({ success: false, message: err.message });
      }
      return res.status(500).json({ success: false, message: "Server error during registration." });
    }
  }
);


// ===============================
// LOGIN ROUTE
// ===============================
app.post("/login", async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password)
    return res.json({ success: false, message: "All fields are required." });

  db.query("SELECT * FROM users WHERE email = ?", [email], async (err, rows) => {
    if (err) return res.json({ success: false, message: "Database error." });
    if (rows.length === 0)
      return res.json({ success: false, message: "No user found with this email." });

    const user = rows[0];
    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch)
      return res.json({ success: false, message: "Incorrect password." });

    res.json({
      success: true,
      message: "Login successful!",
      redirect: "dashboard.html",
      user: {
        id: user.id,
        full_name: user.full_name,
        email: user.email,
        profile_image: user.profile_image,
      },
    });
  });
});


// ===============================
// GET BALANCE
// ===============================
app.get("/balance/:id", (req, res) => {
  const { id } = req.params;
  db.query("SELECT accbal FROM users WHERE id = ?", [id], (err, rows) => {
    if (err) return res.json({ success: false, message: "Database error." });
    if (rows.length === 0) return res.json({ success: false, message: "User not found." });
    res.json({ success: true, balance: rows[0].accbal });
  });
});

// ===============================
// GET TRANSACTIONS
// ===============================
app.get("/transactions/:id", (req, res) => {
  const { id } = req.params;
  db.query("SELECT date, type, amount, status FROM transactions WHERE user_id = ? ORDER BY date DESC LIMIT 10", [id], (err, rows) => {
    if (err) return res.json({ success: false, message: "Database error." });
    res.json({ success: true, transactions: rows });
  });
});

// ===============================
// SEND MONEY
// ===============================
app.post("/send-money", (req, res) => {
  const { senderId, receiverMobile, amount } = req.body;
  if (!senderId || !receiverMobile || !amount || amount <= 0) return res.json({ success: false, message: "Invalid input." });

  db.query("SELECT accbal, mobile_no FROM users WHERE id = ?", [senderId], (err, senderRows) => {
    if (err) return res.json({ success: false, message: "Database error." });
    if (senderRows.length === 0) return res.json({ success: false, message: "Sender not found." });

    const sender = senderRows[0];
    if (sender.mobile_no === receiverMobile) return res.json({ success: false, message: "Cannot send money to yourself." });
    if (amount > sender.accbal) return res.json({ success: false, message: "Insufficient balance." });

    db.query("SELECT id, accbal FROM users WHERE mobile_no = ?", [receiverMobile], (err2, receiverRows) => {
      if (err2) return res.json({ success: false, message: "Database error." });
      if (receiverRows.length === 0) return res.json({ success: false, message: "Receiver not found." });

      const receiver = receiverRows[0];

      db.query("UPDATE users SET accbal = accbal - ? WHERE id = ?", [amount, senderId], (err3) => {
        if (err3) return res.json({ success: false, message: "Error updating sender balance." });

        db.query("UPDATE users SET accbal = accbal + ? WHERE id = ?", [amount, receiver.id], (err4) => {
          if (err4) return res.json({ success: false, message: "Error updating receiver balance." });

          db.query("INSERT INTO transactions (user_id, type, amount, status, date) VALUES (?, 'Debit', ?, 'Success', NOW())", [senderId, amount], (err5) => {
            if (err5) return res.json({ success: false, message: "Error saving sender transaction." });

            db.query("INSERT INTO transactions (user_id, type, amount, status, date) VALUES (?, 'Credit', ?, 'Success', NOW())", [receiver.id, amount], (err6) => {
              if (err6) return res.json({ success: false, message: "Error saving receiver transaction." });
              res.json({ success: true, message: `₹${amount} sent successfully to ${receiverMobile}` });
            });
          });
        });
      });
    });
  });
});

// ===============================
// WITHDRAW → withdraws table
// ===============================
app.post("/withdraw", (req, res) => {
  const { userId, amount } = req.body;
  if (!userId || !amount || amount <= 0) return res.json({ success: false, message: "Invalid amount." });

  db.query("SELECT accbal FROM users WHERE id = ?", [userId], (err, rows) => {
    if (err) return res.json({ success: false, message: "Database error." });
    if (rows.length === 0) return res.json({ success: false, message: "User not found." });
    if (amount > rows[0].accbal) return res.json({ success: false, message: "Insufficient balance." });

    db.query("UPDATE users SET accbal = accbal - ? WHERE id = ?", [amount, userId], (err2) => {
      if (err2) return res.json({ success: false, message: "Error updating balance." });

      db.query("INSERT INTO withdraws (user_id, amount, status, date) VALUES (?, ?, 'Success', NOW())", [userId, amount], (err3) => {
        if (err3) return res.json({ success: false, message: "Error saving withdrawal." });
        res.json({ success: true, message: `₹${amount} withdrawn successfully!` });
      });
    });
  });
});

// ===============================
// DEPOSIT REQUEST → depositreq
// ===============================
app.post("/depositreq", (req, res) => {
  const { userId, amount, txnId } = req.body;
  if (!userId || !amount || amount <= 0 || !txnId) return res.json({ success: false, message: "Invalid input." });

  db.query("INSERT INTO depositreq (user_id, amount, txnId, status, date) VALUES (?, ?, ?, 'Pending', NOW())", [userId, amount, txnId], (err) => {
    if (err) return res.json({ success: false, message: "Error saving deposit request." });
    res.json({ success: true, message: "Deposit request submitted successfully!" });
  });
});

// ===============================
// WITHDRAW REQUEST → withdrawreq
// ===============================
app.post("/withdrawreq", (req, res) => {
  const { userId, amount, upiId } = req.body;
  if (!userId || !amount || amount <= 0 || !upiId) return res.json({ success: false, message: "Invalid input." });

  db.query("SELECT accbal FROM users WHERE id = ?", [userId], (err, rows) => {
    if (err) return res.json({ success: false, message: "Database error." });
    if (rows.length === 0) return res.json({ success: false, message: "User not found." });
    if (amount > rows[0].accbal) return res.json({ success: false, message: "Insufficient balance." });

    db.query("INSERT INTO withdrawreq (user_id, amount, upiId, status, date) VALUES (?, ?, ?, 'Pending', NOW())", [userId, amount, upiId], (err2) => {
      if (err2) return res.json({ success: false, message: "Error saving withdrawal request." });
      res.json({ success: true, message: "Withdrawal request submitted successfully!" });
    });
  });
});

// ===============================
// ADMIN ENDPOINTS
// ===============================

// GET USERS
app.get("/admin/users", (req, res) => {
  db.query("SELECT id, full_name, email, mobile_no, accbal FROM users", (err, rows) => {
    if (err) return res.json({ success: false, message: "Database error." });
    res.json({ success: true, users: rows });
  });
});

// UPDATE BALANCE
app.post("/admin/update-balance", (req, res) => {
  const { userId, newBal } = req.body;
  if (!userId || newBal < 0) return res.json({ success: false, message: "Invalid input." });
  db.query("UPDATE users SET accbal = ? WHERE id = ?", [newBal, userId], (err) => {
    if (err) return res.json({ success: false, message: "Error updating balance." });
    res.json({ success: true, message: "Balance updated successfully!" });
  });
});

// VIEW PENDING DEPOSITS
app.get("/admin/depositreq", (req, res) => {
  db.query(
    `SELECT d.id, d.user_id, d.amount, d.txnId, d.status, d.date, u.full_name 
     FROM depositreq d
     JOIN users u ON d.user_id = u.id
     WHERE d.status = 'Pending'
     ORDER BY d.date DESC`,
    (err, rows) => {
      if (err) return res.json({ success: false, message: "Database error." });
      res.json({ success: true, deposits: rows });
    }
  );
});

// APPROVE DEPOSIT
app.post("/admin/approve-depositreq", (req, res) => {
  const { depId } = req.body;
  if (!depId) return res.json({ success: false, message: "Invalid deposit ID." });

  db.query("SELECT * FROM depositreq WHERE id = ? AND status = 'Pending'", [depId], (err, rows) => {
    if (err || rows.length === 0) return res.json({ success: false, message: "Deposit not found or already processed." });

    const deposit = rows[0];
    db.query("UPDATE users SET accbal = accbal + ? WHERE id = ?", [deposit.amount, deposit.user_id], (err2) => {
      if (err2) return res.json({ success: false, message: "Error updating balance." });

      db.query("UPDATE depositreq SET status='Success' WHERE id = ?", [depId], (err3) => {
        if (err3) return res.json({ success: false, message: "Error updating deposit request." });

        db.query("INSERT INTO transactions (user_id, type, amount, status, date) VALUES (?, 'Credit', ?, 'Success', NOW())", [deposit.user_id, deposit.amount], (err4) => {
          if (err4) return res.json({ success: false, message: "Error saving transaction." });
          res.json({ success: true, message: `Deposit of ₹${deposit.amount} approved successfully!` });
        });
      });
    });
  });
});

// DELETE DEPOSIT
app.post("/admin/delete-depositreq", (req, res) => {
  const { depId } = req.body;
  if (!depId) return res.json({ success: false, message: "Invalid deposit ID." });

  db.query("DELETE FROM depositreq WHERE id = ? AND status = 'Pending'", [depId], (err, result) => {
    if (err) return res.json({ success: false, message: "Error deleting deposit request." });
    if (result.affectedRows === 0) return res.json({ success: false, message: "Deposit not found or already processed." });
    res.json({ success: true, message: "Deposit request deleted successfully." });
  });
});

// VIEW PENDING WITHDRAWALS
app.get("/admin/withdrawreq", (req, res) => {
  db.query(
    `SELECT wr.id, wr.user_id, wr.amount, wr.upiId, wr.status, wr.date, u.full_name
     FROM withdrawreq wr
     JOIN users u ON wr.user_id = u.id
     WHERE wr.status = 'Pending'
     ORDER BY wr.date DESC`,
    (err, rows) => {
      if (err) return res.json({ success: false, message: "Database error." });
      res.json({ success: true, withdrawals: rows });
    }
  );
});

// APPROVE WITHDRAWAL
app.post("/admin/approve-withdrawreq", (req, res) => {
  const { wdId } = req.body;
  if (!wdId) return res.json({ success: false, message: "Invalid withdrawal ID." });

  db.query("SELECT * FROM withdrawreq WHERE id = ? AND status = 'Pending'", [wdId], (err, rows) => {
    if (err || rows.length === 0) return res.json({ success: false, message: "Withdrawal request not found or already processed." });

    const request = rows[0];

    db.query("SELECT accbal FROM users WHERE id = ?", [request.user_id], (err2, userRows) => {
      if (err2 || userRows.length === 0) return res.json({ success: false, message: "User not found." });
      if (request.amount > userRows[0].accbal) return res.json({ success: false, message: "Insufficient balance." });

      db.query("UPDATE users SET accbal = accbal - ? WHERE id = ?", [request.amount, request.user_id], (err3) => {
        if (err3) return res.json({ success: false, message: "Error updating balance." });

        db.query("UPDATE withdrawreq SET status='Success' WHERE id = ?", [wdId], (err4) => {
          if (err4) return res.json({ success: false, message: "Error updating withdrawal status." });

          db.query("INSERT INTO transactions (user_id, type, amount, status, date) VALUES (?, 'Debit', ?, 'Success', NOW())", [request.user_id, request.amount], (err5) => {
            if (err5) return res.json({ success: false, message: "Error saving transaction." });
            res.json({ success: true, message: `Withdrawal of ₹${request.amount} approved successfully!` });
          });
        });
      });
    });
  });
});

// DELETE WITHDRAWAL
app.post("/admin/delete-withdrawreq", (req, res) => {
  const { wdId } = req.body;
  if (!wdId) return res.json({ success: false, message: "Invalid withdrawal ID." });

  db.query("DELETE FROM withdrawreq WHERE id = ? AND status = 'Pending'", [wdId], (err, result) => {
    if (err) return res.json({ success: false, message: "Error deleting withdrawal request." });
    if (result.affectedRows === 0) return res.json({ success: false, message: "Withdrawal request not found or already processed." });
    res.json({ success: true, message: "Withdrawal request deleted successfully." });
  });
});


// GET user by mobile number
app.get("/find-user/:mobile", (req, res) => {
  const { mobile } = req.params;
  db.query("SELECT id, full_name FROM users WHERE mobile_no = ?", [mobile], (err, rows) => {
    if (err) return res.json({ success: false, message: "Database error" });
    if (rows.length === 0) return res.json({ success: false, message: "User not found" });
    res.json({ success: true, user: rows[0] });
  });
});

// ===============================
// START SERVER
// ===============================
const PORT = 3000;
app.listen(PORT, () => console.log(`🚀 Server running on http://localhost:${PORT}`));
