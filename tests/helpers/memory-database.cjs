// Synthetic, in-memory database adapter. It never opens a file or connects to a service.
const {DatabaseSync}=require('node:sqlite');
class MemoryDatabase{
 constructor(){this.sqlite=new DatabaseSync(':memory:');this.queue=Promise.resolve();}
 prepare(sql){const db=this;const statement=(values=[])=>({bind(...bound){return statement(bound);},async all(){return {results:db.sqlite.prepare(sql).all(...values),success:true,meta:{changes:0}};},async first(){return db.sqlite.prepare(sql).get(...values)||null;},async run(){if(/^\s*SELECT\b/i.test(sql))return this.all();const result=db.sqlite.prepare(sql).run(...values);return {results:[],success:true,meta:{changes:Number(result.changes)}};}});return statement();}
 batch(statements){const result=this.queue.then(async()=>{this.sqlite.exec('BEGIN IMMEDIATE');try{const results=[];for(const statement of statements)results.push(await statement.run());this.sqlite.exec('COMMIT');return results;}catch(error){this.sqlite.exec('ROLLBACK');throw error;}});this.queue=result.catch(()=>{});return result;}
 close(){this.sqlite.close();}
}
module.exports={MemoryDatabase};
