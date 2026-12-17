import {readFileSync} from 'node:fs'
import type {NextApiRequest,NextApiResponse} from 'next'
import {one,read,tx} from '../../packages/storage/db'
export default function handler(req:NextApiRequest,res:NextApiResponse){
 let id=String(req.query.id),session=one('SELECT * FROM sessions WHERE id=?',req.cookies.yd||'')
 if(!session||!/^[0-9a-f]{64}$/.test(id)||!tx(()=>read(session.scene).runs.some(r=>r.user===session.user&&r.nodes.some((n:any)=>n.url==='/api/video?id='+id))))return res.status(403).end()
 res.setHeader('Content-Type','video/mp4');res.end(readFileSync('.local/video/'+id+'.mp4'))
}
