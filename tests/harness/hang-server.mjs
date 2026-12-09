// 연결은 받지만 응답을 주지 않는 서버 (사내망이 멈춘 상황 흉내)
import http from 'node:http';
http.createServer(() => {}).listen(8097, '127.0.0.1', () => console.log('hang server on 8097'));
