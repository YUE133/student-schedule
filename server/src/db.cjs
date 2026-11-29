/**
 * MySQL 连接池。
 *
 * 说明：这台机器只有 1.6GB 内存，MySQL 已调成 innodb_buffer_pool_size=128M，
 * 所以连接池刻意开得小（8 条）。连接不是瓶颈，内存才是。
 */
const mysql = require("mysql2/promise");
const config = require("./config.cjs");

const pool = mysql.createPool(config.db);

/** 取一条 */
async function one(sql, params) {
  const [rows] = await pool.execute(sql, params);
  return rows[0] || null;
}

/** 取多行 */
async function many(sql, params) {
  const [rows] = await pool.execute(sql, params);
  return rows;
}

/** 执行，返回 { affectedRows, insertId } */
async function run(sql, params) {
  const [r] = await pool.execute(sql, params);
  return r;
}

/**
 * 事务包装。
 *
 * 用途：一次请求要写多张表时必须用它 —— 比如打卡要同时写
 * user_checkpoint_checkins 和 point_logs，中间失败就全回滚，
 * 否则会出现「打卡记录在、积分没加」的脏数据。
 */
async function tx(fn) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const out = await fn(conn);
    await conn.commit();
    return out;
  } catch (e) {
    try {
      await conn.rollback();
    } catch {
      /* 回滚失败就让原始错误冒出去，别被它盖掉 */
    }
    throw e;
  } finally {
    conn.release();
  }
}

/** 启动自检：连不上就直接退出，别等第一个请求才发现 */
async function ping() {
  const conn = await pool.getConnection();
  try {
    await conn.ping();
  } finally {
    conn.release();
  }
}

module.exports = { pool, one, many, run, tx, ping };
